// @ts-check
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, installStagingEdgeWindow } from './staging-test.js';
import {
  STAGING_LIFECYCLE_EMAIL,
  STAGING_CONVERSATION_ORDER_REFERENCE,
  STAGING_OPERATIONS_ORDER_PHONE,
  STAGING_REGIONAL_MEMBER_LIFECYCLE_EMAIL,
  STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
  buildStagingAuthPassword,
} from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const sharedPassword = buildStagingAuthPassword(
  process.env.E2E_STAGING_PASSWORD || process.env.E2E_PASSWORD || '',
);
const accounts = [
  {
    role: 'admin',
    email: String(
      process.env.E2E_ADMIN_EMAIL ||
        process.env.E2E_STAGING_EMAIL ||
        process.env.E2E_EMAIL ||
        'e2e.admin@staging.kumeelalnahab.com',
    ).trim(),
    password: process.env.E2E_ADMIN_PASSWORD
      ? buildStagingAuthPassword(process.env.E2E_ADMIN_PASSWORD)
      : sharedPassword,
    expectedPathPrefix: '/admin',
  },
  {
    role: 'technician',
    email: String(
      process.env.E2E_TECHNICIAN_EMAIL || 'e2e.technician@staging.kumeelalnahab.com',
    ).trim(),
    password: process.env.E2E_TECHNICIAN_PASSWORD
      ? buildStagingAuthPassword(process.env.E2E_TECHNICIAN_PASSWORD)
      : sharedPassword,
    expectedPathPrefix: '/technician',
  },
  {
    role: 'technician',
    kind: 'technicianManager',
    email: String(
      process.env.E2E_TECHNICIAN_MANAGER_EMAIL || 'e2e.technician-manager@staging.kumeelalnahab.com',
    ).trim(),
    password: process.env.E2E_TECHNICIAN_MANAGER_PASSWORD
      ? buildStagingAuthPassword(process.env.E2E_TECHNICIAN_MANAGER_PASSWORD)
      : process.env.E2E_TECHNICIAN_PASSWORD
        ? buildStagingAuthPassword(process.env.E2E_TECHNICIAN_PASSWORD)
        : sharedPassword,
    expectedPathPrefix: '/technician',
  },
  {
    role: 'customer',
    email: String(
      process.env.E2E_CUSTOMER_EMAIL || 'e2e.customer@staging.kumeelalnahab.com',
    ).trim(),
    password: process.env.E2E_CUSTOMER_PASSWORD
      ? buildStagingAuthPassword(process.env.E2E_CUSTOMER_PASSWORD)
      : sharedPassword,
    expectedPathPrefix: '/customer',
  },
];

const authCookieNames = new Set(['tarkeeb_session', 'tarkeeb_refresh']);
const supabaseUrl = String(process.env.STAGING_SUPABASE_URL || '').replace(/\/+$/, '');
const supabasePublishableKey = String(process.env.SUPABASE_STAGING_PUBLISHABLE_KEY || '');
const supabaseSecretKey = String(process.env.SUPABASE_STAGING_SECRET_KEY || '');

async function pageApi(page, path, { method = 'GET', data } = {}) {
  return page.evaluate(async ({ nextPath, nextMethod, nextData }) => {
    const response = await fetch(nextPath, {
      method: nextMethod,
      credentials: 'same-origin',
      headers: nextData === undefined ? {} : { 'Content-Type': 'application/json' },
      body: nextData === undefined ? undefined : JSON.stringify(nextData),
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  }, { nextPath: path, nextMethod: method, nextData: data });
}

function stagingWranglerFlags(names) {
  const toml = readFileSync(new URL('../edge-api/wrangler.toml', import.meta.url), 'utf8');
  const section = toml.split(/^\[env\.staging\.vars\]\s*$/m)[1]?.split(/^\[/m)[0] || '';
  return Object.fromEntries(names.map((name) => {
    const match = section.match(new RegExp(`^${name}\\s*=\\s*"(true|false)"\\s*$`, 'm'));
    if (!match) throw new Error(`${name} is not declared in [env.staging.vars]`);
    return [name, match[1] === 'true'];
  }));
}

async function directPasswordLogin(request, email, password) {
  return request.post(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    headers: { apikey: supabasePublishableKey },
    data: { email, password },
  });
}

async function bearerApi(request, path, accessToken, { method = 'GET', data } = {}) {
  const response = await request.fetch(path, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'X-Workspace-Role': 'technician',
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    data,
  });
  return { status: response.status(), body: await response.json().catch(() => ({})) };
}

function stagingBackendHeaders() {
  return {
    apikey: supabaseSecretKey,
    'User-Agent': 'rentit-staging-gate/1.0',
  };
}

async function cleanupAtomicImportJobs(request) {
  const headers = {
    ...stagingBackendHeaders(),
  };
  const jobsResponse = await request.get(`${supabaseUrl}/rest/v1/import_jobs`, {
    headers,
    params: { select: 'id', file_name: 'like.e2e-atomic-import-*' },
  });
  if (!jobsResponse.ok()) {
    throw new Error(`Unable to list Staging E2E import jobs (${jobsResponse.status()}).`);
  }
  const jobs = await jobsResponse.json();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const chunksResponse = await request.delete(`${supabaseUrl}/rest/v1/import_job_chunks`, {
      headers,
      params: { job_id: `eq.${String(job.id)}` },
    });
    if (!chunksResponse.ok()) {
      throw new Error(`Unable to clean Staging E2E import chunks (${chunksResponse.status()}).`);
    }
    const jobResponse = await request.delete(`${supabaseUrl}/rest/v1/import_jobs`, {
      headers,
      params: { id: `eq.${String(job.id)}` },
    });
    if (!jobResponse.ok()) {
      throw new Error(`Unable to clean Staging E2E import job (${jobResponse.status()}).`);
    }
  }
}

async function cleanupConversationOrder(request) {
  const response = await request.delete(`${supabaseUrl}/rest/v1/service_orders`, {
    headers: stagingBackendHeaders(),
    params: { request_number: `eq.${STAGING_CONVERSATION_ORDER_REFERENCE}` },
  });
  if (!response.ok()) {
    throw new Error(`Unable to clean Staging E2E conversation order (${response.status()}).`);
  }
}

async function signIn(page, account) {
  await page.goto('/signin');
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await page.locator('input[name="email"]').fill(account.email);
    const passwordInput = page.locator('input[name="password"]');
    await passwordInput.fill(account.password);
    await page.locator('button[type="submit"]').click();

    await Promise.race([
      page.waitForURL((url) => !/\/(?:login|signin)(?:[/?#]|$)/.test(url.pathname), { timeout: 7_000 }),
      page.getByText('Service disabled by kill switch', { exact: true }).waitFor({ state: 'visible', timeout: 7_000 }),
    ]).catch(() => {});

    if (!/\/(?:login|signin)(?:[/?#]|$)/.test(new URL(page.url()).pathname)) break;
    const propagationDelay = await page.getByText('Service disabled by kill switch', { exact: true }).isVisible().catch(() => false);
    if (!propagationDelay || attempt === 3) break;
    await page.waitForTimeout(4_000);
    await page.reload();
  }

  await expect(page).not.toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });

  const destination = new URL(page.url());
  expect(destination.hostname).toBe('staging.trkeebpro.app');
  expect(destination.pathname.startsWith(account.expectedPathPrefix)).toBe(true);
}

test.describe('Staging authenticated journey', () => {
  test.describe.configure({ retries: 0 });
  test.skip(!appEnabled, 'Authentication is tested only while APP_ENABLED=true in Staging.');

  test('a user-selected password persists and is not requested again', async ({ browser, page }) => {
    test.setTimeout(90_000);
    const manager = accounts.find(({ kind }) => kind === 'technicianManager');
    test.skip(!manager?.email || !manager?.password, 'Set Staging-only technician manager credentials.');

    const rotationEmail = 'e2e.password-rotation@staging.kumeelalnahab.com';
    const passwordBase = `Aa1!${randomBytes(18).toString('base64url')}`;
    const temporaryPassword = `${passwordBase}Temporary1!`;
    const chosenPassword = `${passwordBase}Chosen2!`;
    let rotationTechnicianId = '';

    await signIn(page, manager);

    try {
      const scopedOrders = await pageApi(
        page,
        `/api/technician/orders?page=1&pageSize=50&search=${encodeURIComponent(STAGING_OPERATIONS_ORDER_PHONE)}`,
      );
      expect(scopedOrders.status, JSON.stringify(scopedOrders.body)).toBe(200);
      const receiptOrder = scopedOrders.body.orders?.find(
        (order) => String(order.phone || '') === STAGING_OPERATIONS_ORDER_PHONE,
      );
      expect(receiptOrder).toBeTruthy();
      const receiptOrderId = String(receiptOrder.numericId || receiptOrder.id || '').replace(/^ORD-/i, '');
      expect(Number(receiptOrderId)).toBeGreaterThan(0);
      const initiallyReceived = Boolean(receiptOrder.warehouseReceivedAt);
      const changedReceipt = await pageApi(
        page,
        `/api/technician/orders/${receiptOrderId}/warehouse-receipt`,
        { method: 'PUT', data: { received: !initiallyReceived } },
      );
      expect(changedReceipt.status, JSON.stringify(changedReceipt.body)).toBe(200);
      expect(Boolean(changedReceipt.body.order?.warehouseReceivedAt)).toBe(!initiallyReceived);
      const restoredReceipt = await pageApi(
        page,
        `/api/technician/orders/${receiptOrderId}/warehouse-receipt`,
        { method: 'PUT', data: { received: initiallyReceived } },
      );
      expect(restoredReceipt.status, JSON.stringify(restoredReceipt.body)).toBe(200);
      expect(Boolean(restoredReceipt.body.order?.warehouseReceivedAt)).toBe(initiallyReceived);

      const existingTeam = await pageApi(page, '/api/technician/team-summary');
      expect(existingTeam.status, JSON.stringify(existingTeam.body)).toBe(200);
      const existingMember = existingTeam.body.members?.find(
        (member) => String(member.email || '').toLowerCase() === rotationEmail,
      );
      if (existingMember?.technicianId) {
        const removed = await pageApi(page, `/api/operations/technicians/${existingMember.technicianId}`, { method: 'DELETE' });
        expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      }

      const created = await pageApi(page, '/api/operations/technicians', {
        method: 'POST',
        data: {
          firstName: '[E2E]',
          lastName: 'Password Rotation',
          email: rotationEmail,
          phone: '0500000087',
          password: temporaryPassword,
          coverageKeys: ['Riyadh'],
          status: 'available',
          notes: 'Password persistence and team lifecycle verification',
        },
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      rotationTechnicianId = String(created.body.technician?.id || '');

      const updated = await pageApi(page, `/api/operations/technicians/${rotationTechnicianId}`, {
        method: 'PUT',
        data: {
          firstName: '[E2E]',
          lastName: 'Password Rotation Updated',
          email: rotationEmail,
          phone: '0500000088',
          status: 'busy',
          notes: 'Updated by the owning regional manager',
        },
      });
      expect(updated.status, JSON.stringify(updated.body)).toBe(200);
      expect(updated.body.technician).toMatchObject({
        id: rotationTechnicianId,
        teamRole: 'member',
        status: 'busy',
      });

      const userContext = await browser.newContext({
        baseURL: String(process.env.E2E_BASE_URL || 'https://staging.trkeebpro.app'),
      });
      await installStagingEdgeWindow(userContext);
      const userPage = await userContext.newPage();
      try {
        await userPage.goto('/signin');
        await userPage.locator('input[name="email"]').fill(rotationEmail);
        await userPage.locator('input[name="password"]').fill(temporaryPassword);
        await userPage.locator('button[type="submit"]').click();
        await expect(userPage).toHaveURL(/\/change-password(?:[/?#]|$)/, { timeout: 20_000 });

        await userPage.locator('input[name="new-password"]').fill(chosenPassword);
        await userPage.locator('input[name="confirm-password"]').fill(chosenPassword);
        await userPage.locator('button[type="submit"]').click();
        await expect(userPage).toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });

        await userPage.locator('input[name="email"]').fill(rotationEmail);
        await userPage.locator('input[name="password"]').fill(chosenPassword);
        await userPage.locator('button[type="submit"]').click();
        await expect(userPage).toHaveURL(/\/technician(?:[/?#]|$)/, { timeout: 20_000 });
        await expect(userPage).not.toHaveURL(/\/change-password(?:[/?#]|$)/);
        await userPage.reload();
        await expect(userPage).toHaveURL(/\/technician(?:[/?#]|$)/, { timeout: 20_000 });
        await expect(userPage).not.toHaveURL(/\/change-password(?:[/?#]|$)/);
      } finally {
        await userContext.close();
      }
    } finally {
      if (rotationTechnicianId) {
        const removed = await pageApi(page, `/api/operations/technicians/${rotationTechnicianId}`, { method: 'DELETE' });
        expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      }
    }
  });

  test('legacy browser identity migrates and manages the full Supabase account lifecycle', async ({
    browser,
    context,
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const account = accounts[0];
    test.skip(!account.email || !account.password, 'Set a Staging-only password for the admin E2E account.');
    test.skip(!supabaseUrl || !supabasePublishableKey, 'Supabase Staging publishable configuration is required.');

    await signIn(page, account);

    const auditSummary = await pageApi(page, '/api/admin/audit-summary');
    expect(auditSummary.status, JSON.stringify(auditSummary.body)).toBe(200);
    expect(Number(auditSummary.body.summary?.registeredUsers || 0)).toBeGreaterThan(0);
    const auditLogs = await pageApi(page, '/api/admin/audit-logs?page=1&pageSize=10&q=login');
    expect(auditLogs.status, JSON.stringify(auditLogs.body)).toBe(200);
    expect(Array.isArray(auditLogs.body.logs)).toBe(true);
    const notifications = await pageApi(page, '/api/notifications');
    expect(notifications.status, JSON.stringify(notifications.body)).toBe(200);
    expect(Array.isArray(notifications.body.notifications)).toBe(true);
    const serviceOrders = await pageApi(page, '/api/operations/orders?page=1&pageSize=5&includeTotal=false');
    expect(serviceOrders.status, JSON.stringify(serviceOrders.body)).toBe(200);
    expect(Array.isArray(serviceOrders.body.orders)).toBe(true);

    const initialCookies = await context.cookies();
    expect(initialCookies.some((cookie) => cookie.name === 'tarkeeb_session')).toBe(true);
    expect(initialCookies.some((cookie) => cookie.name === 'tarkeeb_refresh')).toBe(true);

    await context.clearCookies({ name: 'tarkeeb_session' });
    expect((await context.cookies()).some((cookie) => cookie.name === 'tarkeeb_session')).toBe(false);

    await page.reload();
    await expect(page).toHaveURL(new RegExp(`${account.expectedPathPrefix}(?:[/?#]|$)`), {
      timeout: 20_000,
    });
    await expect
      .poll(async () => (await context.cookies()).some((cookie) => cookie.name === 'tarkeeb_session'))
      .toBe(true);

    const lifecyclePasswordBase = `Aa1!${randomBytes(18).toString('base64url')}`;
    const initialPassword = `${lifecyclePasswordBase}Lifecycle1!`;
    const changedPassword = `${lifecyclePasswordBase}Lifecycle2!`;
    const userChosenPassword = `${lifecyclePasswordBase}Chosen3!`;
    const technicianInitialPassword = `${lifecyclePasswordBase}Technician1!`;
    const technicianChangedPassword = `${lifecyclePasswordBase}Technician2!`;
    let lifecycleUserId = '';
    let lifecycleTechnicianId = '';
    let regionalMemberUserId = '';
    let regionalMemberTechnicianId = '';
    let conversationOrderId = '';
    try {
      const created = await pageApi(page, '/api/admin/users', {
        method: 'POST',
        data: {
          name: '[E2E] Auth Lifecycle',
          email: STAGING_LIFECYCLE_EMAIL,
          password: initialPassword,
          role: 'customer',
          workspaceRoles: ['customer'],
          status: 'active',
        },
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body.user).toMatchObject({ authManaged: true, status: 'active' });
      lifecycleUserId = String(created.body.user.id);
      expect((await directPasswordLogin(request, STAGING_LIFECYCLE_EMAIL, initialPassword)).status()).toBe(200);

      const rotationContext = await browser.newContext({
        baseURL: String(process.env.E2E_BASE_URL || 'https://staging.trkeebpro.app'),
      });
      await installStagingEdgeWindow(rotationContext);
      const rotationPage = await rotationContext.newPage();
      try {
        await rotationPage.goto('/signin');
        await rotationPage.locator('input[name="email"]').fill(STAGING_LIFECYCLE_EMAIL);
        await rotationPage.locator('input[name="password"]').fill(initialPassword);
        await rotationPage.locator('button[type="submit"]').click();
        await expect(rotationPage).toHaveURL(/\/change-password(?:[/?#]|$)/, { timeout: 20_000 });

        await rotationPage.locator('input[name="new-password"]').fill(userChosenPassword);
        await rotationPage.locator('input[name="confirm-password"]').fill(userChosenPassword);
        await rotationPage.locator('button[type="submit"]').click();
        await expect(rotationPage).toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });

        for (let loginAttempt = 0; loginAttempt < 2; loginAttempt += 1) {
          await rotationPage.locator('input[name="email"]').fill(STAGING_LIFECYCLE_EMAIL);
          await rotationPage.locator('input[name="password"]').fill(userChosenPassword);
          await rotationPage.locator('button[type="submit"]').click();
          await expect(rotationPage).toHaveURL(/\/customer(?:[/?#]|$)/, { timeout: 20_000 });
          await expect(rotationPage).not.toHaveURL(/\/change-password(?:[/?#]|$)/);

          const persistedSession = await pageApi(rotationPage, '/api/auth/session');
          expect(persistedSession.status, JSON.stringify(persistedSession.body)).toBe(200);
          expect(persistedSession.body.user?.mustChangePassword).toBe(false);

          const loggedOut = await pageApi(rotationPage, '/api/auth/logout', { method: 'POST' });
          expect(loggedOut.status, JSON.stringify(loggedOut.body)).toBe(200);
          await rotationPage.goto('/signin');
        }
      } finally {
        await rotationContext.close();
      }

      const disabled = await pageApi(page, `/api/admin/users/${lifecycleUserId}`, {
        method: 'PUT',
        data: {
          name: '[E2E] Auth Lifecycle Updated',
          password: changedPassword,
          role: 'customer',
          workspaceRoles: ['customer'],
          status: 'inactive',
        },
      });
      expect(disabled.status, JSON.stringify(disabled.body)).toBe(200);
      expect(disabled.body.user).toMatchObject({ authManaged: true, status: 'inactive' });
      expect((await directPasswordLogin(request, STAGING_LIFECYCLE_EMAIL, changedPassword)).status()).not.toBe(200);

      const enabled = await pageApi(page, `/api/admin/users/${lifecycleUserId}`, {
        method: 'PUT',
        data: {
          name: '[E2E] Auth Lifecycle Updated',
          role: 'customer',
          workspaceRoles: ['customer'],
          status: 'active',
        },
      });
      expect(enabled.status).toBe(200);
      expect((await directPasswordLogin(request, STAGING_LIFECYCLE_EMAIL, changedPassword)).status()).toBe(200);

      const deleted = await pageApi(page, `/api/admin/users/${lifecycleUserId}`, { method: 'DELETE' });
      expect(deleted.status).toBe(200);
      lifecycleUserId = '';
      expect((await directPasswordLogin(request, STAGING_LIFECYCLE_EMAIL, changedPassword)).status()).not.toBe(200);

      const createdTechnician = await pageApi(page, '/api/operations/technicians', {
        method: 'POST',
        data: {
          firstName: '[E2E]',
          lastName: 'Technician Lifecycle',
          email: STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
          phone: '0500000091',
          password: technicianInitialPassword,
          coverageKeys: ['Riyadh'],
          excelTechnicianCode: 'QAZ-A',
          status: 'available',
          notes: 'Staging technician lifecycle verification',
        },
      });
      expect(createdTechnician.status, JSON.stringify(createdTechnician.body)).toBe(201);
      expect(createdTechnician.body.user).toMatchObject({ authManaged: true, role: 'technician' });
      lifecycleUserId = String(createdTechnician.body.user.id);
      lifecycleTechnicianId = String(createdTechnician.body.technician.id);
      const regionalManagerLogin = await directPasswordLogin(
        request,
        STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
        technicianInitialPassword,
      );
      expect(regionalManagerLogin.status()).toBe(200);
      const regionalManagerSession = await regionalManagerLogin.json();

      const regionalMemberPassword = `${lifecyclePasswordBase}Regional1!`;
      const createdRegionalMember = await bearerApi(
        request,
        '/api/operations/technicians',
        regionalManagerSession.access_token,
        {
          method: 'POST',
          data: {
            firstName: '[E2E]',
            lastName: 'Regional Member',
            email: STAGING_REGIONAL_MEMBER_LIFECYCLE_EMAIL,
            phone: '0500000093',
            password: regionalMemberPassword,
            status: 'available',
            notes: 'Created by regional technician manager',
          },
        },
      );
      expect(createdRegionalMember.status, JSON.stringify(createdRegionalMember.body)).toBe(201);
      regionalMemberUserId = String(createdRegionalMember.body.user.id);
      regionalMemberTechnicianId = String(createdRegionalMember.body.technician.id);
      expect(createdRegionalMember.body.technician).toMatchObject({
        teamRole: 'member',
        managerTechnicianId: lifecycleTechnicianId,
      });

      const conversationOrder = await pageApi(page, '/api/operations/orders', {
        method: 'POST',
        data: {
          soId: STAGING_CONVERSATION_ORDER_REFERENCE,
          customerName: '[E2E] Conversation Customer',
          phone: '0500000098',
          installationDate: '2026-08-16',
          devices: '1x Split AC',
          status: 'Scheduled',
          shippingCity: 'Riyadh',
          shippingAddress: 'Riyadh E2E conversation address',
        },
      });
      expect(conversationOrder.status, JSON.stringify(conversationOrder.body)).toBe(201);
      conversationOrderId = String(conversationOrder.body.order.numericId);
      expect(Number(conversationOrderId)).toBeGreaterThan(0);

      // The Staging assignment write guard is on, so an assigned create needs a matching
      // area policy (ASSIGNMENT_POLICY_REQUIRES_REVIEW). Create unassigned, then assign
      // through the audited manual-assignment path, as the fixture seed does (PR #127).
      const assignedOrder = await pageApi(page, `/api/operations/orders/${conversationOrderId}`, {
        method: 'PUT',
        data: {
          technicianId: lifecycleTechnicianId,
          assignmentReason: 'Assign isolated Staging E2E conversation order',
        },
      });
      expect(assignedOrder.status, JSON.stringify(assignedOrder.body)).toBe(200);
      expect(String(assignedOrder.body.order.technicianId)).toBe(lifecycleTechnicianId);

      const delegatedOrder = await bearerApi(
        request,
        `/api/operations/orders/${conversationOrderId}`,
        regionalManagerSession.access_token,
        { method: 'PUT', data: { technicianId: regionalMemberTechnicianId } },
      );
      expect(delegatedOrder.status, JSON.stringify(delegatedOrder.body)).toBe(200);
      expect(String(delegatedOrder.body.order.technicianId)).toBe(regionalMemberTechnicianId);

      const receivedFromWarehouse = await bearerApi(
        request,
        `/api/technician/orders/${conversationOrderId}/warehouse-receipt`,
        regionalManagerSession.access_token,
        { method: 'PUT', data: { received: true } },
      );
      expect(receivedFromWarehouse.status, JSON.stringify(receivedFromWarehouse.body)).toBe(200);
      expect(receivedFromWarehouse.body.order?.warehouseReceivedAt).toEqual(expect.any(String));

      const undoneWarehouseReceipt = await bearerApi(
        request,
        `/api/technician/orders/${conversationOrderId}/warehouse-receipt`,
        regionalManagerSession.access_token,
        { method: 'PUT', data: { received: false } },
      );
      expect(undoneWarehouseReceipt.status, JSON.stringify(undoneWarehouseReceipt.body)).toBe(200);
      expect(undoneWarehouseReceipt.body.order?.warehouseReceivedAt).toBeNull();

      const managerMessage = await bearerApi(
        request,
        `/api/operations/orders/${conversationOrderId}/messages`,
        regionalManagerSession.access_token,
        { method: 'POST', data: { message: 'Regional manager E2E note' } },
      );
      expect(managerMessage.status, JSON.stringify(managerMessage.body)).toBe(201);

      const regionalMemberLogin = await directPasswordLogin(
        request,
        STAGING_REGIONAL_MEMBER_LIFECYCLE_EMAIL,
        regionalMemberPassword,
      );
      expect(regionalMemberLogin.status()).toBe(200);
      const regionalMemberSession = await regionalMemberLogin.json();
      for (const session of [regionalManagerSession, regionalMemberSession]) {
        const archiveImportDenied = await bearerApi(
          request,
          '/api/operations/orders/import-jobs',
          session.access_token,
          { method: 'POST', data: { orders: [] } },
        );
        expect(archiveImportDenied.status, JSON.stringify(archiveImportDenied.body)).toBe(403);
      }
      const memberDelegationDenied = await bearerApi(
        request,
        `/api/operations/orders/${conversationOrderId}`,
        regionalMemberSession.access_token,
        { method: 'PUT', data: { technicianId: lifecycleTechnicianId } },
      );
      expect(memberDelegationDenied.status, JSON.stringify(memberDelegationDenied.body)).toBe(403);
      const memberMessage = await bearerApi(
        request,
        `/api/operations/orders/${conversationOrderId}/messages`,
        regionalMemberSession.access_token,
        { method: 'POST', data: { message: 'Regional member E2E note' } },
      );
      expect(memberMessage.status, JSON.stringify(memberMessage.body)).toBe(201);

      const unrelatedTechnicianLogin = await directPasswordLogin(
        request,
        accounts[1].email,
        accounts[1].password,
      );
      expect(unrelatedTechnicianLogin.status()).toBe(200);
      const unrelatedTechnicianSession = await unrelatedTechnicianLogin.json();
      const unrelatedRead = await bearerApi(
        request,
        `/api/operations/orders/${conversationOrderId}/messages`,
        unrelatedTechnicianSession.access_token,
      );
      expect(unrelatedRead.status, JSON.stringify(unrelatedRead.body)).toBe(403);

      const managerRead = await bearerApi(
        request,
        `/api/operations/orders/${conversationOrderId}/messages`,
        regionalManagerSession.access_token,
      );
      expect(managerRead.status, JSON.stringify(managerRead.body)).toBe(200);
      expect(managerRead.body.messages).toEqual(expect.arrayContaining([
        expect.objectContaining({ body: 'Regional manager E2E note', actorRole: 'technician' }),
        expect.objectContaining({ body: 'Regional member E2E note', actorRole: 'technician' }),
      ]));

      const updatedRegionalMember = await bearerApi(
        request,
        `/api/operations/technicians/${regionalMemberTechnicianId}`,
        regionalManagerSession.access_token,
        {
          method: 'PUT',
          data: {
            firstName: '[E2E]',
            lastName: 'Regional Member Updated',
            email: STAGING_REGIONAL_MEMBER_LIFECYCLE_EMAIL,
            phone: '0500000094',
            status: 'busy',
            notes: 'Updated by regional technician manager',
          },
        },
      );
      expect(updatedRegionalMember.status, JSON.stringify(updatedRegionalMember.body)).toBe(200);
      expect(updatedRegionalMember.body.technician).toMatchObject({
        id: regionalMemberTechnicianId,
        teamRole: 'member',
        managerTechnicianId: lifecycleTechnicianId,
        status: 'busy',
      });

      await cleanupConversationOrder(request);
      conversationOrderId = '';

      const deletedRegionalMember = await bearerApi(
        request,
        `/api/operations/technicians/${regionalMemberTechnicianId}`,
        regionalManagerSession.access_token,
        { method: 'DELETE' },
      );
      expect(deletedRegionalMember.status, JSON.stringify(deletedRegionalMember.body)).toBe(200);
      regionalMemberTechnicianId = '';
      regionalMemberUserId = '';

      const updatedTechnician = await pageApi(page, `/api/operations/technicians/${lifecycleTechnicianId}`, {
        method: 'PUT',
        data: {
          firstName: '[E2E]',
          lastName: 'Technician Updated',
          email: STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
          phone: '0500000092',
          password: technicianChangedPassword,
          coverageKeys: ['Riyadh', 'Diriyah'],
          excelTechnicianCode: 'QAZ-B',
          status: 'busy',
          notes: 'Updated through scoped PostgREST',
        },
      });
      expect(updatedTechnician.status, JSON.stringify(updatedTechnician.body)).toBe(200);
      expect(updatedTechnician.body.technician).toMatchObject({
        id: lifecycleTechnicianId,
        status: 'busy',
        excelTechnicianCode: 'QAZ-B',
      });
      expect(
        (await directPasswordLogin(
          request,
          STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
          technicianInitialPassword,
        )).status(),
      ).not.toBe(200);
      expect(
        (await directPasswordLogin(
          request,
          STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
          technicianChangedPassword,
        )).status(),
      ).toBe(200);

      const disabledTechnician = await pageApi(page, `/api/admin/users/${lifecycleUserId}`, {
        method: 'PUT',
        data: {
          name: '[E2E] Technician Updated',
          role: 'technician',
          workspaceRoles: ['technician'],
          status: 'inactive',
          phone: '0500000092',
          coverageKeys: ['Riyadh', 'Diriyah'],
          excelTechnicianCode: 'QAZ-B',
          technicianStatus: 'busy',
          notes: 'Updated through scoped PostgREST',
        },
      });
      expect(disabledTechnician.status, JSON.stringify(disabledTechnician.body)).toBe(200);
      expect(disabledTechnician.body.user).toMatchObject({ status: 'inactive', authManaged: true });
      expect(
        (await directPasswordLogin(
          request,
          STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
          technicianChangedPassword,
        )).status(),
      ).not.toBe(200);

      const enabledTechnician = await pageApi(page, `/api/admin/users/${lifecycleUserId}`, {
        method: 'PUT',
        data: {
          name: '[E2E] Technician Updated',
          role: 'technician',
          workspaceRoles: ['technician'],
          status: 'active',
          phone: '0500000092',
          coverageKeys: ['Riyadh', 'Diriyah'],
          excelTechnicianCode: 'QAZ-B',
          technicianStatus: 'busy',
          notes: 'Updated through scoped PostgREST',
        },
      });
      expect(enabledTechnician.status, JSON.stringify(enabledTechnician.body)).toBe(200);
      expect(
        (await directPasswordLogin(
          request,
          STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
          technicianChangedPassword,
        )).status(),
      ).toBe(200);

      const deletedTechnician = await pageApi(page, `/api/operations/technicians/${lifecycleTechnicianId}`, {
        method: 'DELETE',
      });
      expect(deletedTechnician.status, JSON.stringify(deletedTechnician.body)).toBe(200);
      lifecycleTechnicianId = '';
      lifecycleUserId = '';
      expect(
        (await directPasswordLogin(
          request,
          STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
          technicianChangedPassword,
        )).status(),
      ).not.toBe(200);
    } finally {
      if (conversationOrderId) {
        await cleanupConversationOrder(request);
        conversationOrderId = '';
      }
      if (regionalMemberTechnicianId) {
        await pageApi(page, `/api/operations/technicians/${regionalMemberTechnicianId}`, { method: 'DELETE' }).catch(() => null);
      }
      if (regionalMemberUserId) {
        await pageApi(page, `/api/admin/users/${regionalMemberUserId}`, { method: 'DELETE' }).catch(() => null);
      }
      if (lifecycleTechnicianId) {
        await pageApi(page, `/api/operations/technicians/${lifecycleTechnicianId}`, { method: 'DELETE' }).catch(() => null);
      }
      if (lifecycleUserId) {
        await pageApi(page, `/api/admin/users/${lifecycleUserId}`, { method: 'DELETE' }).catch(() => null);
      }
    }

    test.skip(!supabaseSecretKey, 'Supabase Staging backend configuration is required.');
    await cleanupAtomicImportJobs(request);
    const importFileName = `e2e-atomic-import-${Date.now()}.xlsx`;
    try {
      const createdImport = await pageApi(page, '/api/operations/orders/import-jobs', {
        method: 'POST',
        data: {
          fileName: importFileName,
          chunkSize: 10,
          processMode: 'manual',
          sourceChannel: 'e2e_staging',
          importSource: 'e2e_staging',
          providerId: 'e2e_staging',
          orders: [{
            requestNumber: `E2E-IMPORT-${Date.now()}`,
            status: 'pending',
            importStatus: 'pending',
          }],
        },
      });
      expect(createdImport.status, JSON.stringify(createdImport.body)).toBe(201);
      expect(createdImport.body.job).toMatchObject({
        fileName: importFileName,
        status: 'pending',
        totalRows: 1,
      });
      const importJobId = String(createdImport.body.job?.id || '');
      expect(importJobId.length).toBeGreaterThan(10);

      const readImport = await pageApi(page, `/api/operations/orders/import-jobs/${importJobId}`);
      expect(readImport.status, JSON.stringify(readImport.body)).toBe(200);
      expect(readImport.body.job).toMatchObject({
        id: importJobId,
        fileName: importFileName,
        status: 'pending',
        totalRows: 1,
      });

      const chunksResponse = await request.get(`${supabaseUrl}/rest/v1/import_job_chunks`, {
        headers: stagingBackendHeaders(),
        params: { select: 'job_id,chunk_index,row_count', job_id: `eq.${importJobId}` },
      });
      expect(chunksResponse.status()).toBe(200);
      expect(await chunksResponse.json()).toEqual([{
        job_id: importJobId,
        chunk_index: 0,
        row_count: 1,
      }]);
    } finally {
      await cleanupAtomicImportJobs(request);
    }

    const logoutResponsePromise = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/auth/logout' &&
        response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /تسجيل الخروج|Logout/i }).first().click();
    expect((await logoutResponsePromise).status()).toBe(200);
    await expect(page).toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });
    await expect
      .poll(async () => (await context.cookies()).filter((cookie) => authCookieNames.has(cookie.name)))
      .toHaveLength(0);
  });

  test('mobile session rotates tokens and rejects refresh after logout', async ({ request }) => {
    test.setTimeout(90_000);
    const account = accounts.find(({ role }) => role === 'technician');
    test.skip(
      !process.env.E2E_TECHNICIAN_EMAIL || !process.env.E2E_TECHNICIAN_PASSWORD || !account?.email || !account?.password,
      'Set explicit Staging-only technician credentials before testing the mobile token lifecycle.',
    );

    const loginResponse = await request.post('/api/mobile/auth/login', {
      data: {
        email: account.email,
        password: account.password,
        workspaceRole: account.role,
      },
    });
    expect(loginResponse.status()).toBe(200);
    const loginBody = await loginResponse.json();
    expect(loginBody.accessToken).toEqual(expect.any(String));
    expect(loginBody.accessToken.length).toBeGreaterThan(20);
    expect(loginBody.refreshToken).toEqual(expect.any(String));
    expect(loginBody.refreshToken.length).toBeGreaterThan(0);
    expect(Number(loginBody.expiresAt)).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(loginBody.user?.workspaceRoles).toContain(account.role);

    const refreshResponse = await request.post('/api/mobile/auth/refresh', {
      data: { refreshToken: loginBody.refreshToken },
    });
    expect(refreshResponse.status()).toBe(200);
    const refreshed = await refreshResponse.json();
    expect(refreshed.accessToken).toEqual(expect.any(String));
    expect(refreshed.accessToken.length).toBeGreaterThan(20);
    expect(refreshed.refreshToken).toEqual(expect.any(String));
    expect(refreshed.refreshToken.length).toBeGreaterThan(0);
    expect(Number(refreshed.expiresAt)).toBeGreaterThan(Math.floor(Date.now() / 1000));

    const technicianOrders = await request.get('/api/technician/orders?page=1&pageSize=5', {
      headers: {
        Authorization: `Bearer ${refreshed.accessToken}`,
        'X-Workspace-Role': account.role,
      },
    });
    const technicianOrdersBody = await technicianOrders.json();
    expect(technicianOrders.status(), JSON.stringify(technicianOrdersBody)).toBe(200);
    expect(Array.isArray(technicianOrdersBody.orders)).toBe(true);

    const logoutResponse = await request.post('/api/mobile/auth/logout', {
      headers: {
        Authorization: `Bearer ${refreshed.accessToken}`,
        'X-Workspace-Role': account.role,
      },
      data: { refreshToken: refreshed.refreshToken },
    });
    expect(logoutResponse.status()).toBe(200);
    expect(await logoutResponse.json()).toMatchObject({ ok: true });

    let rejectedRefresh = await request.post('/api/mobile/auth/refresh', {
      data: { refreshToken: refreshed.refreshToken },
    });
    if (rejectedRefresh.status() === 429) {
      const retryAfterSeconds = Math.max(
        1,
        Math.min(65, Number(rejectedRefresh.headers()['retry-after']) || 60),
      );
      await new Promise((resolve) => setTimeout(resolve, (retryAfterSeconds + 1) * 1000));
      rejectedRefresh = await request.post('/api/mobile/auth/refresh', {
        data: { refreshToken: refreshed.refreshToken },
      });
    }
    expect(rejectedRefresh.status()).toBe(401);
    expect(rejectedRefresh.headers()['x-auth-invalidated']).toBe('true');
  });

  test('technician manager sees project orders separately from ordinary service orders', async ({ page }) => {
    const account = accounts.find(({ kind }) => kind === 'technicianManager');
    test.skip(!account?.email || !account?.password, 'Set Staging-only technician manager credentials.');

    await signIn(page, account);
    const managedProjects = await pageApi(page, '/api/technician/projects');
    expect(managedProjects.status, JSON.stringify(managedProjects.body)).toBe(200);
    expect(Array.isArray(managedProjects.body.projects)).toBe(true);

    await page.goto('/technician/projects');
    await expect(page.getByText(/طلبات المشاريع|Project orders/i).first()).toBeVisible();
    await expect(page.getByText(/مهامي|My tasks|جميع الطلبات|All tasks/i).first()).toBeVisible();
  });

  test('admin can load the assignment policy section', async ({ page }) => {
    const account = accounts.find(({ role }) => role === 'admin');
    test.skip(!account?.email || !account?.password, 'Set Staging-only admin credentials.');

    await signIn(page, account);

    // The route requires the operational date, as the admin panel sends it.
    const riyadhToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
    const policies = await pageApi(page, `/api/operations/assignment-policies?date=${riyadhToday}`);
    expect(policies.status, JSON.stringify(policies.body)).toBe(200);
    // The engine flags are a deliberate per-environment setting (off on Staging since
    // 2026-10-31). Assert the deployed Worker reports what wrangler.toml declares for
    // Staging, instead of assuming they are on.
    const declared = stagingWranglerFlags(['ASSIGNMENT_POLICY_HTTP_ENABLED', 'ASSIGNMENT_POLICY_WRITES_ENABLED']);
    expect(policies.body.engine?.httpEnabled).toBe(declared.ASSIGNMENT_POLICY_HTTP_ENABLED);
    expect(policies.body.engine?.writesEnabled).toBe(declared.ASSIGNMENT_POLICY_WRITES_ENABLED);
    expect(Array.isArray(policies.body.cities)).toBe(true);
    expect(Array.isArray(policies.body.managers)).toBe(true);

    await page.goto('/admin/operations/assignments');
    await page.getByRole('tab', { name: /سياسات المناطق|Area policies/ }).click();
    await expect(page.locator('.assignment-policies-panel')).toBeVisible();
    await expect(page.getByRole('heading', { name: /سياسات المناطق|Area policies/ })).toBeVisible();
  });

});
