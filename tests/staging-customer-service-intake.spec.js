// @ts-check
import { expect, test } from './staging-test.js';
import { buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const sharedPassword = buildStagingAuthPassword(process.env.E2E_STAGING_PASSWORD || '');
const customerServiceEmail = String(process.env.E2E_CUSTOMER_SERVICE_EMAIL || 'e2e.customer-service@staging.kumeelalnahab.com');
const customerServicePassword = process.env.E2E_CUSTOMER_SERVICE_PASSWORD
  ? buildStagingAuthPassword(process.env.E2E_CUSTOMER_SERVICE_PASSWORD)
  : sharedPassword;
const operationsEmail = String(process.env.E2E_OPERATIONS_MANAGER_EMAIL || 'e2e.operations-manager@staging.kumeelalnahab.com');
const operationsPassword = process.env.E2E_OPERATIONS_MANAGER_PASSWORD
  ? buildStagingAuthPassword(process.env.E2E_OPERATIONS_MANAGER_PASSWORD)
  : sharedPassword;

async function login(request, email, password) {
  const response = await request.post('/api/auth/browser/login', { data: { email, password } });
  expect(response.status()).toBe(200);
}

test('customer service creates an order, links its complaint to one customer file, and rejects a cross-customer link', async ({ page, request }) => {
  test.skip(!appEnabled, 'Authenticated Staging workflow runs only while the guarded window is open.');
  await login(request, customerServiceEmail, customerServicePassword);

  const referencesResponse = await request.get('/api/order-intake/reference-data');
  expect(referencesResponse.status()).toBe(200);
  const references = await referencesResponse.json();
  const city = references.cities.find((item) => item.code === 'riyadh') || references.cities[0];
  const device = references.deviceTypes.find((item) => item.code === 'split') || references.deviceTypes[0];
  expect(city?.code).toBeTruthy();
  expect(device?.code).toBeTruthy();
  expect(references.orderSources.some((item) => item.code === 'customer_service')).toBe(true);

  const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  // Keep this reference numeric to guard against classifying every long digit
  // sequence as a phone before checking the order identity columns.
  const soId = unique;
  const phone = `05${unique.slice(-8).padStart(8, '7')}`;
  const createResponse = await request.post('/api/operations/orders', { data: {
    soId, woId: `WO-E2E-${unique}`, customer: '[E2E] Customer Service Intake', phone,
    installationDate: new Date().toISOString().slice(0, 10), preferredTime: '09:00',
    shippingCity: city.nameEn, cityCode: city.code, district: 'E2E District', shippingAddress: 'E2E District - Staging only',
    orderSourceCode: 'customer_service', intakeChannelCode: 'phone', importMethodCode: 'manual',
    devices: `* 1 X ${device.nameEn}`, deviceItems: [{ code: device.code, acType: device.acType, name: device.nameEn, quantity: 1 }],
  } });
  expect(createResponse.status()).toBe(201);
  const created = await createResponse.json();
  const createdOrder = created.order;
  expect(createdOrder?.id).toBeTruthy();

  const otherSoId = `CS-E2E-OTHER-${unique}`;
  const otherPhone = `05${String(Number(unique.slice(-8)) + 1).slice(-8).padStart(8, '6')}`;
  const otherOrderResponse = await request.post('/api/operations/orders', { data: {
    soId: otherSoId, woId: `WO-E2E-OTHER-${unique}`, customer: '[E2E] Other Customer', phone: otherPhone,
    installationDate: new Date().toISOString().slice(0, 10), preferredTime: '10:00',
    shippingCity: city.nameEn, cityCode: city.code, district: 'E2E Other District', shippingAddress: 'E2E Other District - Staging only',
    orderSourceCode: 'customer_service', intakeChannelCode: 'phone', importMethodCode: 'manual',
    devices: `* 1 X ${device.nameEn}`, deviceItems: [{ code: device.code, acType: device.acType, name: device.nameEn, quantity: 1 }],
  } });
  expect(otherOrderResponse.status()).toBe(201);
  const otherCreated = await otherOrderResponse.json();

  const complaintReference = `CS-E2E-CMP-${unique}`;
  const complaintData = {
    requestNumber: complaintReference,
    customerName: '[E2E] Customer Service Intake',
    phone,
    city: city.nameEn,
    addressText: 'E2E District - Staging only',
    category: 'delay',
    complaintChannel: 'phone',
    urgency: 'normal',
    contactPreference: 'phone',
    preferredResolution: 'call_customer',
    followUpDate: new Date().toISOString().slice(0, 10),
    details: 'E2E linked complaint for the bounded customer file.',
    linkedOrderId: String(createdOrder.id),
    linkedOrderReference: 'BROWSER-SUPPLIED-REFERENCE-MUST-NOT-WIN',
  };
  const complaintResponse = await request.post('/api/customer-service/complaints', { data: complaintData });
  expect(complaintResponse.status()).toBe(201);
  const complaintPayload = await complaintResponse.json();
  expect(complaintPayload.complaint.linkedOrderReference).toBe(soId);

  const fileResponse = await request.get(`/api/customer-service/customer-file?phone=${encodeURIComponent(phone)}`);
  expect(fileResponse.status()).toBe(200);
  const customerFile = await fileResponse.json();
  expect(customerFile.orders.some((order) => String(order.soId || order.requestNumber) === soId)).toBe(true);
  expect(customerFile.orders.some((order) => String(order.soId || order.requestNumber) === otherSoId)).toBe(false);
  expect(customerFile.complaints.some((complaint) => complaint.requestNumber === complaintReference && complaint.linkedOrderReference === soId)).toBe(true);

  const referenceFileResponse = await request.get(`/api/customer-service/customer-file?q=${encodeURIComponent(soId)}`);
  expect(referenceFileResponse.status()).toBe(200);
  const referenceFile = await referenceFileResponse.json();
  expect(referenceFile.orders.some((order) => String(order.soId || order.requestNumber) === soId)).toBe(true);

  const internationalPhone = `+966${phone.slice(1)}`;
  const internationalPhoneResponse = await request.get(`/api/customer-service/customer-file?q=${encodeURIComponent(internationalPhone)}`);
  expect(internationalPhoneResponse.status()).toBe(200);
  const internationalPhoneFile = await internationalPhoneResponse.json();
  expect(internationalPhoneFile.orders.some((order) => String(order.soId || order.requestNumber) === soId)).toBe(true);

  // The standalone API request fixture has its own cookie jar. Authenticate the
  // browser context explicitly before proving the deployed visual workspace.
  await login(page.context().request, customerServiceEmail, customerServicePassword);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/customer-service/complaints/new');
  await page.locator('#customer-service-global-search').fill(soId);
  await page.locator('.cs-search-entry-form button[type="submit"]').click();
  await expect(page.getByText(soId, { exact: true }).first()).toBeVisible();

  await page.goto(`/customer-service/customer-file/${encodeURIComponent(phone)}`);
  await expect(page.locator('.customer-context-workspace')).toBeVisible();
  await expect(page.getByText(soId, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(complaintReference, { exact: true }).first()).toBeVisible();
  await expect(page.locator('.customer-linked-order').first()).toContainText(soId);
  expect(await page.locator('.customer-context-workspace').evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);

  const crossCustomerResponse = await request.post('/api/customer-service/complaints', { data: {
    ...complaintData,
    requestNumber: `CS-E2E-CROSS-${unique}`,
    linkedOrderId: String(otherCreated.order.id),
    linkedOrderReference: otherSoId,
  } });
  expect(crossCustomerResponse.status()).toBe(409);
  expect((await crossCustomerResponse.json()).message).toMatch(/different customer/i);

  await request.post('/api/auth/logout');
  await login(request, operationsEmail, operationsPassword);
  const filteredResponse = await request.get(`/api/operations/orders?pageSize=50&includeTotal=false&search=${encodeURIComponent(soId)}&cities=${encodeURIComponent(city.code)}&sources=customer_service`);
  expect(filteredResponse.status()).toBe(200);
  const filtered = await filteredResponse.json();
  const orders = Array.isArray(filtered.orders) ? filtered.orders : filtered.items;
  expect(orders.some((order) => String(order.soId || order.requestNumber) === soId)).toBe(true);
});
