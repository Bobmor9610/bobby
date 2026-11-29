// @ts-check
import { expect, test } from './staging-test.js';
import { buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const sharedPassword = buildStagingAuthPassword(process.env.E2E_STAGING_PASSWORD || '');
const accounts = {
  admin: {
    email: String(process.env.E2E_ADMIN_EMAIL || 'e2e.admin@staging.kumeelalnahab.com'),
    password: process.env.E2E_ADMIN_PASSWORD ? buildStagingAuthPassword(process.env.E2E_ADMIN_PASSWORD) : sharedPassword,
  },
  customerService: {
    email: String(process.env.E2E_CUSTOMER_SERVICE_EMAIL || 'e2e.customer-service@staging.kumeelalnahab.com'),
    password: process.env.E2E_CUSTOMER_SERVICE_PASSWORD ? buildStagingAuthPassword(process.env.E2E_CUSTOMER_SERVICE_PASSWORD) : sharedPassword,
  },
  operations: {
    email: String(process.env.E2E_OPERATIONS_MANAGER_EMAIL || 'e2e.operations-manager@staging.kumeelalnahab.com'),
    password: process.env.E2E_OPERATIONS_MANAGER_PASSWORD ? buildStagingAuthPassword(process.env.E2E_OPERATIONS_MANAGER_PASSWORD) : sharedPassword,
  },
};

async function login(request, account) {
  await request.post('/api/auth/logout');
  const response = await request.post('/api/auth/browser/login', { data: account });
  expect(response.status()).toBe(200);
}

test('central device catalog lifecycle preserves historical orders and city filters', async ({ request }) => {
  test.setTimeout(90_000);
  test.skip(!appEnabled, 'Catalog mutation runs only during the guarded Staging window.');

  const code = 'e2e_catalog_lifecycle';
  const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const soId = `CS-CATALOG-${unique}`;
  let originalCatalog;

  try {
    await login(request, accounts.admin);
    const originalResponse = await request.get('/api/admin/order-intake/device-types');
    expect(originalResponse.status()).toBe(200);
    originalCatalog = await originalResponse.json();

    const testDevice = {
      code,
      nameAr: 'مكيف اختبار مركزي',
      nameEn: 'Central catalog test AC',
      acType: 'package',
      aliases: [],
      isActive: true,
      sortOrder: 9990,
    };
    const activeItems = originalCatalog.deviceTypes.some((item) => item.code === code)
      ? originalCatalog.deviceTypes.map((item) => item.code === code ? { ...item, ...testDevice } : item)
      : [...originalCatalog.deviceTypes, testDevice];
    const activateResponse = await request.put('/api/admin/order-intake/device-types', {
      data: { expectedRevision: originalCatalog.revision, items: activeItems },
    });
    expect(activateResponse.status()).toBe(200);

    await login(request, accounts.customerService);
    // Retry connection resets on this read only; business/HTTP failures and
    // catalog/order mutations retain their original assertions and semantics.
    const intakeReferencesResponse = await request.get('/api/order-intake/reference-data', { maxRetries: 2 });
    expect(intakeReferencesResponse.status()).toBe(200);
    const intakeReferences = await intakeReferencesResponse.json();
    expect(intakeReferences.deviceTypes.some((item) => item.code === code)).toBe(true);
    const city = intakeReferences.cities.find((item) => item.code === 'riyadh') || intakeReferences.cities[0];
    expect(city?.code).toBeTruthy();

    const createResponse = await request.post('/api/operations/orders', { data: {
      soId,
      woId: `WO-CATALOG-${unique}`,
      customer: '[E2E] Catalog Lifecycle',
      phone: `05${unique.slice(-8).padStart(8, '6')}`,
      installationDate: new Date().toISOString().slice(0, 10),
      preferredTime: '10:00',
      shippingCity: city.nameEn,
      cityCode: city.code,
      district: 'E2E Catalog District',
      shippingAddress: 'E2E Catalog District - Staging only',
      orderSourceCode: 'customer_service',
      intakeChannelCode: 'phone',
      importMethodCode: 'manual',
      devices: '* 1 X Central catalog test AC',
      deviceItems: [{ code, acType: 'package', name: 'Central catalog test AC', quantity: 1 }],
    } });
    expect(createResponse.status()).toBe(201);

    await login(request, accounts.operations);
    const operationsReferencesResponse = await request.get('/api/operations/reference-data');
    expect(operationsReferencesResponse.status()).toBe(200);
    const operationsReferences = await operationsReferencesResponse.json();
    expect(operationsReferences.cities.some((item) => item.code === city.code)).toBe(true);
    expect(operationsReferences.deviceTypes.some((item) => item.code === code && item.acType === 'package')).toBe(true);

    const filteredBeforeDisable = await request.get(`/api/operations/orders?pageSize=50&includeTotal=false&search=${encodeURIComponent(soId)}&cities=${encodeURIComponent(city.code)}&sources=customer_service&acTypes=package`);
    expect(filteredBeforeDisable.status()).toBe(200);
    const beforeBody = await filteredBeforeDisable.json();
    const beforeOrders = Array.isArray(beforeBody.orders) ? beforeBody.orders : beforeBody.items;
    expect(beforeOrders.some((order) => String(order.soId || order.requestNumber) === soId)).toBe(true);

    await login(request, accounts.admin);
    const currentResponse = await request.get('/api/admin/order-intake/device-types');
    expect(currentResponse.status()).toBe(200);
    const currentCatalog = await currentResponse.json();
    const disableResponse = await request.put('/api/admin/order-intake/device-types', {
      data: {
        expectedRevision: currentCatalog.revision,
        items: currentCatalog.deviceTypes.map((item) => item.code === code ? { ...item, isActive: false } : item),
      },
    });
    expect(disableResponse.status()).toBe(200);

    await login(request, accounts.customerService);
    const disabledReferencesResponse = await request.get('/api/order-intake/reference-data');
    expect(disabledReferencesResponse.status()).toBe(200);
    const disabledReferences = await disabledReferencesResponse.json();
    expect(disabledReferences.deviceTypes.some((item) => item.code === code)).toBe(false);

    await login(request, accounts.operations);
    const filteredAfterDisable = await request.get(`/api/operations/orders?pageSize=50&includeTotal=false&search=${encodeURIComponent(soId)}&cities=${encodeURIComponent(city.code)}&sources=customer_service&acTypes=package`);
    expect(filteredAfterDisable.status()).toBe(200);
    const afterBody = await filteredAfterDisable.json();
    const afterOrders = Array.isArray(afterBody.orders) ? afterBody.orders : afterBody.items;
    expect(afterOrders.some((order) => String(order.soId || order.requestNumber) === soId)).toBe(true);
  } finally {
    if (originalCatalog) {
      await login(request, accounts.admin);
      const latestResponse = await request.get('/api/admin/order-intake/device-types');
      if (latestResponse.status() === 200) {
        const latestCatalog = await latestResponse.json();
        const restoreResponse = await request.put('/api/admin/order-intake/device-types', {
          data: { expectedRevision: latestCatalog.revision, items: originalCatalog.deviceTypes },
        });
        expect(restoreResponse.status()).toBe(200);
      }
    }
  }
});
