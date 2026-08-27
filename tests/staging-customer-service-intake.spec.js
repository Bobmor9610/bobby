// @ts-check
import { expect, test } from '@playwright/test';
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

test('customer service creates a catalog-backed order visible through city and source filters', async ({ request }) => {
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
  const soId = `CS-E2E-${unique}`;
  const phone = `05${unique.slice(-8).padStart(8, '7')}`;
  const createResponse = await request.post('/api/operations/orders', { data: {
    soId, woId: `WO-E2E-${unique}`, customer: '[E2E] Customer Service Intake', phone,
    installationDate: new Date().toISOString().slice(0, 10), preferredTime: '09:00',
    shippingCity: city.nameEn, cityCode: city.code, district: 'E2E District', shippingAddress: 'E2E District - Staging only',
    orderSourceCode: 'customer_service', intakeChannelCode: 'phone', importMethodCode: 'manual',
    devices: `* 1 X ${device.nameEn}`, deviceItems: [{ code: device.code, acType: device.acType, name: device.nameEn, quantity: 1 }],
  } });
  expect(createResponse.status()).toBe(201);

  await request.post('/api/auth/logout');
  await login(request, operationsEmail, operationsPassword);
  const filteredResponse = await request.get(`/api/operations/orders?pageSize=50&includeTotal=false&search=${encodeURIComponent(soId)}&cities=${encodeURIComponent(city.code)}&sources=customer_service`);
  expect(filteredResponse.status()).toBe(200);
  const filtered = await filteredResponse.json();
  const orders = Array.isArray(filtered.orders) ? filtered.orders : filtered.items;
  expect(orders.some((order) => String(order.soId || order.requestNumber) === soId)).toBe(true);
});
