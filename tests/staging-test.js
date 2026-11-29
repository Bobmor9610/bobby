import { test as base, expect } from '@playwright/test';
import { readSmokeWindowValue, stagingEdgeHeadersForUrl } from '../scripts/staging-edge-window.mjs';

const requestMethods = ['fetch', 'get', 'post', 'put', 'patch', 'delete', 'head'];
const wrappedContexts = new WeakSet();

function addStagingHeaderToRequests(requestContext) {
  if (!readSmokeWindowValue()) return;
  if (wrappedContexts.has(requestContext)) return;
  wrappedContexts.add(requestContext);
  for (const method of requestMethods) {
    const original = requestContext[method].bind(requestContext);
    requestContext[method] = (url, options = {}) => {
      const edgeHeaders = stagingEdgeHeadersForUrl(url);
      return original(url, Object.keys(edgeHeaders).length
        ? { ...options, headers: { ...(options.headers || {}), ...edgeHeaders } }
        : options);
    };
  }
}

export async function installStagingEdgeWindow(context) {
  if (!readSmokeWindowValue()) return;
  addStagingHeaderToRequests(context.request);
  await context.route('**/*', (route) => {
    const edgeHeaders = stagingEdgeHeadersForUrl(route.request().url());
    return Object.keys(edgeHeaders).length
      ? route.continue({ headers: { ...route.request().headers(), ...edgeHeaders } })
      : route.continue();
  });
}

export const test = base.extend({
  page: async ({ context }, use) => {
    await installStagingEdgeWindow(context);
    const page = await context.newPage();
    await use(page);
    await page.close();
  },
  request: async ({ playwright }, use) => {
    const requestContext = await playwright.request.newContext({ baseURL: 'https://staging.trkeebpro.app' });
    addStagingHeaderToRequests(requestContext);
    await use(requestContext);
    await requestContext.dispose();
  },
});

export { expect };
