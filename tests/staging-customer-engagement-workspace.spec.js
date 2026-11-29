// @ts-check
import { expect, test } from './staging-test.js';
import { buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const sharedPassword = buildStagingAuthPassword(process.env.E2E_STAGING_PASSWORD || '');
const customerServiceEmail = String(
  process.env.E2E_CUSTOMER_SERVICE_EMAIL || 'e2e.customer-service@staging.kumeelalnahab.com',
);
const customerServicePassword = process.env.E2E_CUSTOMER_SERVICE_PASSWORD
  ? buildStagingAuthPassword(process.env.E2E_CUSTOMER_SERVICE_PASSWORD)
  : sharedPassword;

async function login(request) {
  const response = await request.post('/api/auth/browser/login', {
    data: { email: customerServiceEmail, password: customerServicePassword },
  });
  expect(response.status()).toBe(200);
}

async function assertNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => ({
    body: document.body.scrollWidth - document.body.clientWidth,
    document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));
  expect(overflow.body).toBeLessThanOrEqual(1);
  expect(overflow.document).toBeLessThanOrEqual(1);
}

async function searchFollowUp(page, reference) {
  const response = page.waitForResponse((result) => result.request().method() === 'GET'
    && result.url().includes('/api/customer-service/engagement/follow-ups')
    && new URL(result.url()).searchParams.get('search') === reference);
  await page.locator('#customer-engagement-search').fill(reference);
  await page.locator('.ces-search-bar button[type="submit"]').click();
  expect((await response).status()).toBe(200);
}

async function selectScope(page, index, scope) {
  await expect(page.locator('.ces-loader')).toBeHidden();
  const response = page.waitForResponse((result) => result.request().method() === 'GET'
    && result.url().includes('/api/customer-service/engagement/follow-ups')
    && new URL(result.url()).searchParams.get('scope') === scope);
  await page.locator('.ces-segmented button').nth(index).click();
  expect((await response).status()).toBe(200);
  await expect(page.locator('.ces-loader')).toBeHidden();
}

test('customer service completes a real contact outcome from the responsive follow-up workspace', async ({ page }) => {
  test.setTimeout(90000);
  test.skip(!appEnabled, 'Authenticated Staging workflow runs only while the guarded window is open.');

  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await login(page.context().request);
  const referencesResponse = await page.context().request.get('/api/order-intake/reference-data');
  expect(referencesResponse.status()).toBe(200);
  const references = await referencesResponse.json();
  const city = references.cities.find((item) => item.code === 'riyadh') || references.cities[0];
  const device = references.deviceTypes.find((item) => item.code === 'split') || references.deviceTypes[0];
  expect(city?.code).toBeTruthy();
  expect(device?.code).toBeTruthy();
  const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const soId = `CS-CONTACT-${unique}`;
  const phone = `05${unique.slice(-8).padStart(8, '7')}`;
  const createOrderResponse = await page.context().request.post('/api/operations/orders', { data: {
    soId, woId: `WO-CONTACT-${unique}`, customer: '[E2E] Contact Outcome', phone,
    installationDate: new Date().toISOString().slice(0, 10), preferredTime: '09:00',
    shippingCity: city.nameEn, cityCode: city.code, district: 'E2E Contact', shippingAddress: 'E2E Contact - Staging only',
    orderSourceCode: 'customer_service', intakeChannelCode: 'phone', importMethodCode: 'manual',
    devices: `* 1 X ${device.nameEn}`, deviceItems: [{ code: device.code, acType: device.acType, name: device.nameEn, quantity: 1 }],
  } });
  expect(createOrderResponse.status()).toBe(201);
  const createdOrder = (await createOrderResponse.json()).order;
  const createdOrderId = Number(createdOrder?.numericId);
  expect(createdOrderId).toBeGreaterThan(0);
  const automatedComplaintReference = `CS-AUTO-CMP-${unique}`;
  const automatedComplaintResponse = await page.context().request.post('/api/customer-service/complaints', { data: {
    requestNumber: automatedComplaintReference,
    customerName: '[E2E] Automated Follow-up',
    phone,
    city: city.nameEn,
    addressText: 'E2E automated follow-up - Staging only',
    category: 'delay',
    complaintChannel: 'phone',
    urgency: 'normal',
    contactPreference: 'phone',
    preferredResolution: 'call_customer',
    followUpDate: new Date().toISOString().slice(0, 10),
    details: 'E2E complaint proving automatic follow-up materialization.',
    linkedOrderId: String(createdOrder.id),
  } });
  expect(automatedComplaintResponse.status()).toBe(201);
  const materializeResponse = await page.context().request.post('/api/customer-service/engagement/follow-ups/materialize');
  expect(materializeResponse.status()).toBe(200);
  expect((await materializeResponse.json()).outcome).toBe('materialized');
  const automatedQueueResponse = await page.context().request.get(`/api/customer-service/engagement/follow-ups?scope=workspace&due=all&limit=100&search=${encodeURIComponent(automatedComplaintReference)}`);
  expect(automatedQueueResponse.status()).toBe(200);
  const automatedQueue = await automatedQueueResponse.json();
  expect(automatedQueue.results.some((item) => item.subjectReference === automatedComplaintReference
    && item.automationRule === 'complaint_due')).toBe(true);
  const bootstrapResponse = await page.context().request.post(`/api/customer-service/subjects/order/${createdOrderId}/interactions`, { data: {
    channel: 'call', direction: 'outbound', outcome: 'information_provided', occurredAt: new Date().toISOString(),
    idempotencyKey: `contact-bootstrap-${unique}`, publicNote: 'E2E follow-up created for UI verification.',
    nextFollowUp: { dueAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(), reason: 'E2E verify customer contact', priority: 'normal' },
  } });
  expect(bootstrapResponse.status()).toBe(201);

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/customer-service?due=all');

  const workspace = page.getByTestId('customer-engagement-workspace');
  await expect(workspace).toBeVisible();
  await expect(page.locator('.ces-hero h1')).toBeVisible();
  await expect(page.locator('.ces-metrics')).toBeVisible();
  await expect(page.locator('.ces-queue-panel')).toBeVisible();
  await expect(page.getByText('Customer file search', { exact: true })).toHaveCount(0);
  await expect(page.getByText('بحث ملف العميل', { exact: true })).toHaveCount(0);
  await assertNoHorizontalOverflow(page);

  const zamilQueueResponse = page.waitForResponse((response) => response.request().method() === 'GET'
    && response.url().includes('/api/customer-service/engagement/follow-ups')
    && response.url().includes('subjectType=zamil'));
  await page.goto('/customer-service/zamil?due=all');
  expect((await zamilQueueResponse).status()).toBe(200);
  await expect(page.getByTestId('customer-engagement-workspace')).toBeVisible();
  await expect(page.locator('.ces-search-bar')).toBeVisible();
  await expect(page.locator('.ces-metrics')).toHaveCount(0);
  await assertNoHorizontalOverflow(page);

  const schoolQueueResponse = page.waitForResponse((response) => response.request().method() === 'GET'
    && response.url().includes('/api/customer-service/engagement/follow-ups')
    && response.url().includes('subjectType=school'));
  await page.goto('/customer-service/schools?due=all');
  expect((await schoolQueueResponse).status()).toBe(200);
  await expect(page.locator('.ces-search-bar')).toBeVisible();
  await expect(page.locator('.ces-metrics')).toHaveCount(0);
  await assertNoHorizontalOverflow(page);

  await page.goto('/customer-service?due=all');

  await selectScope(page, 1, 'workspace');
  // Persistent Staging can contain more than one page of earlier E2E tasks.
  // Locate this run's fixture through the real search flow instead of assuming
  // it sorts into the first 50 rows of the shared queue.
  await searchFollowUp(page, automatedComplaintReference);
  const automatedCard = page.locator('.ces-followup-card').filter({ hasText: automatedComplaintReference });
  await expect(automatedCard).toBeVisible();
  await expect(automatedCard.locator('.is-automatic')).toBeVisible();
  await selectScope(page, 0, 'mine');
  await searchFollowUp(page, soId);

  const card = page.locator('.ces-followup-card').filter({ hasText: soId });
  await expect(card).toBeVisible();
  await card.locator('.ces-contact-button').click();
  const dialog = page.locator('.ces-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(phone);
  await expect(dialog.locator(`a[href="tel:${phone}"]`)).toBeVisible();
  await expect(dialog.locator(`a[href="https://wa.me/966${phone.slice(1)}"]`)).toBeVisible();
  await dialog.locator('select').nth(1).selectOption('no_answer');
  await dialog.locator('textarea').first().fill('E2E customer did not answer; current follow-up completed.');
  const saveResponse = page.waitForResponse((response) => response.request().method() === 'POST'
    && response.url().includes(`/api/customer-service/subjects/order/${createdOrderId}/interactions`));
  await dialog.locator('.ces-dialog-submit').click();
  expect((await saveResponse).status()).toBe(201);
  await expect(page.locator('.ces-success-notice')).toBeVisible();
  await expect(card).toHaveCount(0);

  await page.locator(`a[href="/customer-service/interactions"]`).first().click();
  await expect(page).toHaveURL(/\/customer-service\/interactions$/);
  await expect(page.locator('.ces-timeline-shell')).toBeVisible();
  await expect(page.locator('.ces-timeline-panel')).toBeVisible();
  await expect(page.locator('.ces-timeline-list')).toContainText('E2E customer did not answer');
  await assertNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/customer-service?due=all');
  await expect(workspace).toBeVisible();
  await expect(page.locator('.ces-actions-panel')).toBeVisible();
  await assertNoHorizontalOverflow(page);

  expect(consoleErrors).toEqual([]);
});
