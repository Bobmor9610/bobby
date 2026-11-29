// @ts-check
import { expect, test, installStagingEdgeWindow } from './staging-test.js';
import { createClient } from '@supabase/supabase-js';
import { buildStagingAuthPassword, executeStagingFixtureCleanupSql } from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });
// One propagation-aware attempt fits inside the guarded release job; retries
// would outlive its cleanup window and hide a genuine replay failure.
test.describe.configure({ retries: 0 });
test.skip(process.env.E2E_APP_ENABLED !== 'true', 'Requires the guarded enabled Staging window.');

async function login(page, role, prefix) {
  const email = String(process.env[`E2E_${role}_EMAIL`] || '');
  const password = buildStagingAuthPassword(process.env[`E2E_${role}_PASSWORD`] || '');
  expect(email).not.toBe(''); expect(password).not.toBe('');
  await page.addInitScript(() => localStorage.setItem('lang', 'en'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(new RegExp(`${prefix}(?:[/?#]|$)`), { timeout: 20000 });
}

async function readApi(page, path) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: 'same-origin' });
    return { status: response.status, body: await response.json() };
  }, path);
}

test('new assigned task becomes visible without search and produces English role-scoped alerts', async ({ browser }) => {
  test.setTimeout(1350000);
  const url = String(process.env.STAGING_SUPABASE_URL || '');
  expect(url.replace(/\/$/, '')).toBe('https://vujcasxqmzltfmstijwu.supabase.co');
  const secret = String(process.env.SUPABASE_STAGING_SECRET_KEY || '');
  expect(secret).not.toBe('');
  const database = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  // The arrival trigger and fixture use the Saudi calendar day. Keep each
  // browser on that same day even when UTC is still the preceding evening.
  const managerContext = await browser.newContext({ baseURL: 'https://staging.trkeebpro.app', timezoneId: 'Asia/Riyadh' });
  const operationsContext = await browser.newContext({ baseURL: 'https://staging.trkeebpro.app', timezoneId: 'Asia/Riyadh', permissions: ['clipboard-read', 'clipboard-write'] });
  await installStagingEdgeWindow(managerContext);
  await installStagingEdgeWindow(operationsContext);
  const manager = await managerContext.newPage(); const operations = await operationsContext.newPage();
  const reference = `E2E-NOTIFICATION-${Date.now()}`;
  let orderId = 0;
  try {
    await login(manager, 'TECHNICIAN_MANAGER', '/technician');
    const initial = await readApi(manager, '/api/technician/orders?page=1&pageSize=50');
    expect(initial.status).toBe(200);
    const technicianId = Number(initial.body.technician?.id);
    expect(technicianId).toBeGreaterThan(0);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
    const created = await database.from('service_orders').insert({
      request_number: reference, external_order_id: reference,
      customer_name: '[E2E] Notification visibility', phone: '0500000097',
      address: 'Isolated Staging notification fixture', address_text: 'Isolated Staging notification fixture',
      ac_type: 'split', service_category: 'split_installation', status: 'pending',
      source: 'e2e_staging', technician_id: technicianId, scheduled_date: today, preferred_date: today,
      // Internal fixture, not a Zamil order: without an explicit non-provider policy the
      // capture guard fails closed with ZAMIL_CAPTURE_REQUIRED (same fix as PR #126).
      closure_policy: 'internal_direct',
      // The Staging assignment write guard rejects an assigned row without complete
      // facts (INVALID_ASSIGNMENT_FACTS); use the fixture seed's Riyadh facts (PR #127).
      city_code: 'riyadh', district: 'E2E Riyadh', ac_count: 1,
    }).select('id').single();
    expect(created.error?.message || '').toBe(''); orderId = Number(created.data?.id);
    expect(orderId).toBeGreaterThan(0);
    // Let the deployed inbox poll emit the real invalidation event. No search,
    // reload or synthetic operations-updated event is used to reveal this task.
    await expect(manager.locator('.technician-order-row').filter({ hasText: reference })).toBeVisible({ timeout: 75000 });
    const received = await readApi(manager, '/api/notifications');
    expect(received.status).toBe(200);
    const receipt = received.body.notifications.find((item) => Number(item.relatedOrderId) === orderId && item.kind === 'task_received');
    expect(receipt?.title).toBe('New task received');
    expect(`${receipt.title} ${receipt.body}`).not.toMatch(/[\u0600-\u06ff]/);
    const blocked = await database.from('service_orders').update({ status: 'suspended', suspension_reason: 'E2E access blocked' }).eq('id', orderId).eq('request_number', reference);
    expect(blocked.error?.message || '').toBe('');
    const notices = await readApi(manager, '/api/notifications');
    expect(notices.body.notifications.find((item) => Number(item.relatedOrderId) === orderId && item.kind === 'team_status_update')?.title).toBe('Team task blocked');
    await login(operations, 'OPERATIONS_MANAGER', '/operations-manager');
    const opsNotices = await readApi(operations, '/api/notifications');
    expect(opsNotices.body.notifications.find((item) => Number(item.relatedOrderId) === orderId && item.kind === 'new_order_today')?.title).toBe('Urgent: new task due today');
    await expect(operations.locator('.notification-today-alert').first()).toBeVisible();
    const overview = await readApi(operations, '/api/admin/system-control/overview');
    expect(overview.status).toBe(200); expect(overview.body.authority).toBe('operations_manager');
    await operations.goto('/operations-manager/system-control');
    await expect(operations.getByRole('heading', { name: 'System control overview' })).toBeVisible();
    await operations.goto(`/operations-manager/technician-file/${technicianId}`);
    const card = operations.locator('.customer-request-card').filter({ hasText: reference });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Copy SO ID' }).click();
    expect(await operations.evaluate(() => navigator.clipboard.readText())).toBe(reference);
    // Exercise the deployed cron -> Queue -> lease -> delivery-result path.
    // A newly enabled Cloudflare Cron Trigger can take 15 minutes to propagate
    // before its first five-minute tick; keep this bounded by that real SLA.
    // These synthetic role accounts have no phone subscriptions, so a truthful
    // no_recipients result is valid; leaving records pending is never valid.
    // Staging deliberately runs only the monitoring-alert cron (staging_cron_alert_only),
    // and that cron never replays the push outbox. Verify delivery only when the
    // replay cron is declared enabled; otherwise record that it is unverified.
    if (process.env.STAGING_PUSH_REPLAY_CRON_ENABLED !== 'true') {
      test.info().annotations.push({
        type: 'skip-step',
        description: 'Push outbox delivery unverified: Staging has no push replay cron (STAGING_PUSH_REPLAY_CRON_ENABLED is not true).',
      });
      return;
    }
    await expect.poll(async () => {
      const notifications = await database.from('notifications').select('id').eq('related_order_id', orderId);
      expect(notifications.error?.message || '').toBe('');
      const ids = (notifications.data || []).map(item => item.id);
      if (ids.length < 2) return false;
      const delivery = await database.from('assignment_push_outbox').select('status,attempt_count').in('notification_id', ids);
      expect(delivery.error?.message || '').toBe('');
      return delivery.data?.length === ids.length && delivery.data.every(item =>
        item.attempt_count > 0 && ['delivered', 'no_recipients'].includes(item.status));
    }, { timeout: 1260000, intervals: [2000, 5000, 10000] }).toBe(true);

  } finally {
    try {
      if (orderId) {
        expect(Number.isSafeInteger(orderId) && orderId > 0).toBe(true);
        expect(reference).toMatch(/^E2E-NOTIFICATION-[0-9]+$/);
        // The real cron can schedule a follow-up for the blocked fixture. Its
        // history deliberately denies service-role DELETE; reuse the guarded
        // linked-Staging fixture path without broadening application grants.
        await executeStagingFixtureCleanupSql(`begin;
          delete from public.customer_follow_ups f using public.service_orders o
          where f.service_order_id = o.id and o.id = ${orderId}
            and o.request_number = '${reference}' and o.source = 'e2e_staging';
          delete from public.service_orders where id = ${orderId}
            and request_number = '${reference}' and source = 'e2e_staging';
          commit;`, 'Exact isolated notification E2E cleanup');
      }
    } finally {
      await managerContext.close(); await operationsContext.close();
    }
  }
});
