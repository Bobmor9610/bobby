// @ts-check
import { expect, test } from './staging-test.js';
import {
  STAGING_OPERATIONS_ORDER_PHONE,
  buildStagingAuthPassword,
} from '../scripts/seed-staging-e2e.mjs';

test.use({ trace: 'off', video: 'off' });

const appEnabled = process.env.E2E_APP_ENABLED === 'true';
const roleAccounts = Object.freeze({
  admin: {
    email: String(process.env.E2E_ADMIN_EMAIL || '').trim(),
    password: buildStagingAuthPassword(process.env.E2E_ADMIN_PASSWORD || ''),
    path: '/admin',
  },
  operationsManager: {
    email: String(process.env.E2E_OPERATIONS_MANAGER_EMAIL || '').trim(),
    password: buildStagingAuthPassword(process.env.E2E_OPERATIONS_MANAGER_PASSWORD || ''),
    path: '/operations-manager',
  },
  technicianManager: {
    email: String(process.env.E2E_TECHNICIAN_MANAGER_EMAIL || '').trim(),
    password: buildStagingAuthPassword(process.env.E2E_TECHNICIAN_MANAGER_PASSWORD || ''),
    path: '/technician',
  },
  technician: {
    email: String(process.env.E2E_TECHNICIAN_EMAIL || '').trim(),
    password: buildStagingAuthPassword(process.env.E2E_TECHNICIAN_PASSWORD || ''),
    path: '/technician',
  },
});

function requireRoleCredentials(role, account) {
  expect(account.email, `Missing explicit ${role} Staging E2E email`).not.toBe('');
  expect(account.password, `Missing explicit ${role} Staging E2E password`).not.toBe('');
}

async function signIn(page, role, { lang = 'en' } = {}) {
  const account = roleAccounts[role];
  requireRoleCredentials(role, account);
  await page.addInitScript((nextLang) => window.localStorage.setItem('lang', nextLang), lang);
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(account.email);
  await page.locator('input[name="password"]').fill(account.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(new RegExp(`${account.path}(?:[/?#]|$)`), { timeout: 20_000 });
  expect(new URL(page.url()).hostname).toBe('staging.trkeebpro.app');
}

const apiPath = (request) => {
  const url = new URL(request.url());
  return url.hostname === 'staging.trkeebpro.app' && url.pathname.startsWith('/api/')
    ? `${url.pathname}${url.search}`
    : '';
};

test.describe('Modern bounded Staging workspaces', () => {
  test.describe.configure({ mode: 'serial', retries: 0 });
  test.skip(!appEnabled, 'Modern workspaces run only inside the bounded APP_ENABLED=true window.');

  test('operations manager loads focused endpoints and submits search explicitly', async ({ page }) => {
    const requests = [];
    page.on('request', (request) => { const path = apiPath(request); if (path) requests.push(path); });
    // Since the 2026-12-01 operations dashboard the home page reads one dashboard view; the former
    // home (aggregate analytics plus a bounded order page) is the /analytics workspace tab.
    const dashboardResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/operations/dashboard' && url.searchParams.get('view') === 'operations';
    });
    await signIn(page, 'operationsManager');
    const dashboardResponse = await dashboardResponsePromise;
    expect(dashboardResponse.ok(), `dashboard view returned ${dashboardResponse.status()}`).toBe(true);
    await expect(page.getByTestId('now-strip')).toBeVisible();
    await expect(page.locator('a[href="/operations-manager/daily"]')).toHaveCount(0);
    await expect(page.locator('a[href="/operations-manager/weekly"]')).toHaveCount(0);
    expect(await page.locator('a[href="/operations-manager/orders"]').count()).toBeGreaterThanOrEqual(1);

    // Typing in the global search does not search until it is submitted.
    const search = page.locator('.ops-global-search-panel input[type="search"]');
    const encodedPhone = encodeURIComponent(STAGING_OPERATIONS_ORDER_PHONE);
    const searchRequests = () => requests.filter((path) => path.includes(`search=${encodedPhone}`)).length;
    const beforeSearchRequests = searchRequests();
    await search.fill(STAGING_OPERATIONS_ORDER_PHONE);
    await page.waitForTimeout(300);
    expect(searchRequests()).toBe(beforeSearchRequests);
    await expect(page).toHaveURL(/\/operations-manager\/?$/);

    const analyticsResponsePromise = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/operations/analytics');
    const ordersResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/operations/orders' && !url.searchParams.has('search') && !url.searchParams.has('category');
    });
    await page.locator('[data-testid="workspace-switcher"] a[data-workspace="analytics"]').click();
    const [analyticsResponse, ordersResponse] = await Promise.all([analyticsResponsePromise, ordersResponsePromise]);
    expect(analyticsResponse.ok(), `analytics returned ${analyticsResponse.status()}`).toBe(true);
    expect(ordersResponse.ok(), `operations orders returned ${ordersResponse.status()}`).toBe(true);
    const initialOrdersResponse = await page.request.get(ordersResponse.url());
    expect(initialOrdersResponse.ok(), `operations orders re-read returned ${initialOrdersResponse.status()}`).toBe(true);
    const initialOrders = await initialOrdersResponse.json();
    expect(Array.isArray(initialOrders.orders)).toBe(true);
    await expect(page).toHaveURL(/\/operations-manager\/analytics$/);

    const allOrdersResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/operations/orders' && url.searchParams.get('sortDir') === 'desc';
    });
    await page.locator('[data-testid="workspace-switcher"] a[data-workspace="orders"]').click();
    expect((await allOrdersResponse).ok()).toBe(true);
    await expect(page).toHaveURL(/\/operations-manager\/orders/);
    await expect(page.locator('.operations-all-orders-filters')).toBeVisible();
    await expect(page.locator('.multi-select-filter')).toHaveCount(5);
    await expect(page.getByText(/استلام المستودع|Warehouse receipt/i).first()).toBeVisible();
    await expect(page.locator('input[name="dateFrom"]')).toBeVisible();
    await expect(page.locator('input[name="dateTo"]')).toBeVisible();
    await expect(page.locator('.operations-export-panel')).toBeVisible();
    await expect(page.locator('.operations-export-panel').getByRole('button')).toHaveCount(2);

    const allOrdersSearch = page.locator('.operations-task-search input[type="search"]');
    await allOrdersSearch.fill(STAGING_OPERATIONS_ORDER_PHONE);
    const submitted = page.waitForResponse((response) => apiPath(response.request()).includes('/api/operations/orders?')
      && response.url().includes(`search=${encodedPhone}`));
    await page.locator('.operations-task-toolbar').getByRole('button', { name: /بحث|Search/i }).click();
    const searchResponse = await submitted;
    expect(searchResponse.ok(), `operations search returned ${searchResponse.status()}`).toBe(true);
    const searchPayload = await searchResponse.json();
    const matchedOrders = Array.isArray(searchPayload.orders) ? searchPayload.orders : [];
    expect(matchedOrders.length, 'Provisioned operations search fixture returned zero results.').toBeGreaterThan(0);
    expect(matchedOrders.some((order) => String(order.phone || '') === STAGING_OPERATIONS_ORDER_PHONE)).toBe(true);
    const matchedRow = page.locator('.operations-task-row', {
      hasText: STAGING_OPERATIONS_ORDER_PHONE,
    });
    await expect(matchedRow).toHaveCount(1);
    await expect(matchedRow).toContainText(STAGING_OPERATIONS_ORDER_PHONE);
    await expect(page).toHaveURL(/\/operations-manager\/orders/);
  });

  test('technician manager separates ordinary, team, and project reads', async ({ page }) => {
    const requests = [];
    page.on('request', (request) => { const path = apiPath(request); if (path) requests.push(path); });
    await page.setViewportSize({ width: 1852, height: 997 });
    await signIn(page, 'technicianManager');
    await expect(page.locator('.technician-export-panel')).toBeVisible();
    await expect(page.locator('.technician-export-panel').getByRole('button')).toHaveCount(3);
    await expect(page.getByText(/Need help from operations|هل تحتاج دعمًا من العمليات/i)).toHaveCount(0);
    const workspaceBox = await page.locator('.technician-workspace.is-regional-manager').boundingBox();
    const queryBox = await page.locator('.technician-order-query-tools').boundingBox();
    expect(workspaceBox).not.toBeNull();
    expect(queryBox).not.toBeNull();
    expect(queryBox.width / workspaceBox.width).toBeGreaterThan(0.9);
    await expect.poll(() => requests.some((path) => path.startsWith('/api/technician/orders'))).toBe(true);
    await page.waitForTimeout(300);
    expect(requests.some((path) => path.startsWith('/api/technician/projects'))).toBe(false);
    expect(requests.some((path) => path.startsWith('/api/technician/team-summary'))).toBe(false);

    await expect(page.locator('a[href="/technician/today"]')).toHaveCount(0);
    await expect(page.locator('a[href="/technician/week"]')).toHaveCount(0);
    await expect(page.locator('a[href="/technician/projects"]')).toHaveCount(1);
    await expect(page.locator('a[href="/technician/team"]')).toHaveCount(1);

    const response = await page.request.get('/api/technician/orders?page=1&pageSize=50');
    expect(response.status()).toBe(200);
    const payload = await response.json();
    expect(Array.isArray(payload.orders)).toBe(true);
    expect(payload.orders.some((order) => String(order.phone || '') === STAGING_OPERATIONS_ORDER_PHONE),
      'The technician-manager adapter must return the scoped fixture phone.').toBe(true);
    const testOrderPhone = STAGING_OPERATIONS_ORDER_PHONE;
    const initialCount = await page.locator('.technician-order-row').count();
    const searchForm = page.locator('.technician-global-search form');
    const searchInput = searchForm.locator('input[type="search"]');
    const beforeSubmitted = requests.filter((path) => path.includes(`search=${encodeURIComponent(testOrderPhone)}`)).length;
    await searchInput.fill(testOrderPhone);
    await page.waitForTimeout(300);
    expect(requests.filter((path) => path.includes(`search=${encodeURIComponent(testOrderPhone)}`)).length).toBe(beforeSubmitted);
    await expect(page.locator('.technician-order-row')).toHaveCount(initialCount);
    await expect(page).toHaveURL(/\/technician\/?$/);

    const searchedResponse = page.waitForResponse((result) => apiPath(result.request()).includes('/api/technician/orders')
      && result.url().includes(`search=${encodeURIComponent(testOrderPhone)}`));
    await searchForm.getByRole('button', { name: /ابحث|Search/i }).click();
    const managerSearchResponse = await searchedResponse;
    expect(managerSearchResponse.ok(), `technician manager search returned ${managerSearchResponse.status()}`).toBe(true);
    const managerSearchPayload = await managerSearchResponse.json();
    const managerMatches = Array.isArray(managerSearchPayload.orders) ? managerSearchPayload.orders : [];
    expect(managerMatches.some((order) => String(order.phone || '') === testOrderPhone)).toBe(true);
    const managerSearchUrl = new URL(managerSearchResponse.url());
    expect(managerSearchUrl.searchParams.has('cities')).toBe(false);
    expect(managerSearchUrl.searchParams.has('acTypes')).toBe(false);
    expect(managerSearchUrl.searchParams.has('warehouseReceipt')).toBe(false);
    expect(managerSearchUrl.searchParams.has('workQueue')).toBe(false);
    const managerMatchedRow = page.locator('.technician-order-row', { hasText: testOrderPhone });
    await expect(managerMatchedRow).toHaveCount(1);
    await expect(managerMatchedRow).toContainText(testOrderPhone);
    await expect(page).toHaveURL(/\/technician\/?$/);
    await expect(page.getByRole('button', { name: /إكسل المستودع|Warehouse Excel/i })).toBeVisible();
    await expect(page.locator('.technician-order-filters').getByText(/استلام المستودع|Warehouse receipt/i)).toBeVisible();

    const projectsRequest = page.waitForRequest((request) => apiPath(request).startsWith('/api/technician/projects'));
    await page.locator('a[href="/technician/projects"]').click();
    await projectsRequest;
    await expect(page).toHaveURL(/\/technician\/projects/);
    expect(requests.some((path) => path.startsWith('/api/technician/team-summary'))).toBe(false);

    const teamRequest = page.waitForRequest((request) => apiPath(request).startsWith('/api/technician/team-summary'));
    await page.locator('a[href="/technician/team"]').click();
    await teamRequest;
    await expect(page).toHaveURL(/\/technician\/team/);
  });

  test('ordinary technician keeps the compact workspace without manager reads', async ({ page }) => {
    const requests = [];
    page.on('request', (request) => { const path = apiPath(request); if (path) requests.push(path); });
    await signIn(page, 'technician');
    await expect.poll(() => requests.some((path) => path.startsWith('/api/technician/orders'))).toBe(true);
    await page.waitForTimeout(300);
    await expect(page.locator('a[href="/technician/today"]')).toHaveCount(0);
    await expect(page.locator('a[href="/technician/week"]')).toHaveCount(0);
    await expect(page.locator('a[href="/technician/projects"]')).toHaveCount(0);
    await expect(page.locator('a[href="/technician/team"]')).toHaveCount(0);
    expect(requests.some((path) => path.startsWith('/api/technician/projects'))).toBe(false);
    expect(requests.some((path) => path.startsWith('/api/technician/team-summary'))).toBe(false);
  });

  test('reload restores authentication and the language direction toggles RTL/LTR', async ({ page }) => {
    await signIn(page, 'technician', { lang: 'ar' });
    const authenticatedPath = new URL(page.url()).pathname;
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`${authenticatedPath}(?:[?#]|$)`));
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('button', { name: 'العربية' })).toBeVisible();
  });
});
