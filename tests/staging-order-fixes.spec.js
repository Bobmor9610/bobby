// @ts-check
import { expect, test } from './staging-test.js';

test.use({ trace: 'off', video: 'off' });

test('deployed all-orders UI applies filters explicitly and shows device count', async ({ page }) => {
  const orderRequests = [];
  const fixturePhone = '0500000098';
  const order = {
    id: 'ORD-901',
    numericId: 901,
    requestNumber: '65916698571',
    soId: '65915767731',
    woId: '65916698571',
    customerName: 'Abdul Basit Jilani',
    phone: fixturePhone,
    city: 'Riyadh',
    district: 'Al Wizarat',
    addressText: 'RCRA7643',
    technicianName: 'Ali Ali',
    scheduledDate: '2026-08-23',
    acType: 'split',
    acCount: 1,
    status: 'scheduled',
  };

  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({
      body: JSON.stringify(body),
      contentType: 'application/json',
      status: 200,
    });

    if (url.pathname === '/api/auth/session') {
      return json({ user: { id: 71, name: 'E2E Operations', email: 'operations@example.test', role: 'operations_manager', workspaceRoles: ['operations_manager'], mustChangePassword: false } });
    }
    if (url.pathname === '/api/operations/orders') {
      orderRequests.push(`${url.pathname}${url.search}`);
      return json({ orders: [order], items: [order], hasMore: false, nextCursor: '' });
    }
    if (url.pathname === '/api/operations/references') {
      return json({ areas: [{ city: 'Riyadh' }], technicians: [] });
    }
    if (url.pathname === '/api/notifications') {
      return json({ notifications: [], unreadCount: 0 });
    }
    return json({});
  });

  await page.goto('/operations-manager/orders');
  await expect(page.locator('.operations-all-orders-filters')).toBeVisible();
  await expect(page.getByRole('button', { name: /تطبيق الفلاتر|Apply filters/i })).toBeVisible();

  const fromDate = '2026-08-01';
  const beforeApply = orderRequests.filter((path) => path.includes(`dateFrom=${fromDate}`)).length;
  await page.locator('input[name="dateFrom"]').fill(fromDate);
  await page.waitForTimeout(300);
  expect(orderRequests.filter((path) => path.includes(`dateFrom=${fromDate}`)).length).toBe(beforeApply);

  await page.getByRole('button', { name: /تطبيق الفلاتر|Apply filters/i }).click();
  await expect.poll(() => orderRequests.some((path) => path.includes(`dateFrom=${fromDate}`))).toBe(true);

  await page.locator('.operations-task-search input[type="search"]').fill(fixturePhone);
  await page.locator('.operations-task-search-button').click();
  await expect.poll(() => orderRequests.some((path) => path.includes(`search=${fixturePhone}`))).toBe(true);

  const matchedRow = page.locator('.operations-task-row', { hasText: fixturePhone });
  await expect(matchedRow).toHaveCount(1);
  await expect(matchedRow.locator('small').filter({ hasText: /عدد المكيفات|Devices/i })).toHaveCount(1);
  await expect(matchedRow).not.toContainText(/Split|سبلت|سبليت/i);
});
