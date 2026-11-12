import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OrderSiteIssuesPanel from './OrderSiteIssuesPanel';
import OpenSiteIssuesPanel from '../Assignment/OpenSiteIssuesPanel';
import { createSiteIssuesApi } from '../../../services/siteIssuesApi';

jest.mock('../../../services/api', () => ({ __esModule: true, default: {} }));
jest.mock('react-router-dom', () => ({ Link: ({ to, children }) => <a href={to}>{children}</a> }));

global.IS_REACT_ACT_ENVIRONMENT = true;
let host; let root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const setValue = (element, value) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
});
const click = (text) => act(async () => { Array.from(host.querySelectorAll('button')).find((b) => b.textContent === text).click(); await flush(); });
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const open = { id: 11, status: 'open', category: 'missing_parts', note: 'Need a longer pipe', reportedByName: 'Member Tech', createdAt: '2026-11-12T08:00:00Z' };
const resolved = { id: 10, status: 'resolved', category: 'customer_unreachable', note: '', reportedByName: 'Member Tech', createdAt: '2026-11-11T08:00:00Z', resolvedByName: 'CS', resolvedAt: '2026-11-11T09:00:00Z', resolutionNote: 'Rescheduled with customer' };

// Owner decision 2026-11-12.
test('shows open and resolved problems and resolves with a required note, then reloads', async () => {
  const api = { listForOrder: jest.fn().mockResolvedValueOnce([open, resolved]).mockResolvedValueOnce([{ ...open, status: 'resolved', resolutionNote: 'Parts delivered' }, resolved]), resolve: jest.fn().mockResolvedValue({}) };
  await act(async () => { root.render(<OrderSiteIssuesPanel lang="en" order={{ id: 77 }} api={api} />); await flush(); });
  expect(api.listForOrder).toHaveBeenCalledWith(77, expect.any(Object));
  expect(host.querySelector('[data-site-issue-open="11"]').textContent).toContain('Missing parts or equipment');
  expect(host.textContent).toContain('Resolved (1)');
  await click('Resolve');
  await click('Confirm resolution');
  expect(host.querySelector('[role="alert"]').textContent).toContain('Write what was done');
  expect(api.resolve).not.toHaveBeenCalled();
  setValue(host.querySelector('[name="resolutionNote"]'), ' Parts delivered ');
  await click('Confirm resolution');
  expect(api.resolve).toHaveBeenCalledWith(11, 'Parts delivered');
  expect(api.listForOrder).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[data-site-issue-open]')).toBeNull();
});

test('reloads when another user already resolved the problem', async () => {
  const api = { listForOrder: jest.fn().mockResolvedValueOnce([open]).mockResolvedValueOnce([]), resolve: jest.fn().mockRejectedValue({ response: { data: { code: 'SITE_ISSUE_ALREADY_RESOLVED' } } }) };
  await act(async () => { root.render(<OrderSiteIssuesPanel lang="en" order={{ id: 77 }} api={api} />); await flush(); });
  await click('Resolve');
  setValue(host.querySelector('[name="resolutionNote"]'), 'Done');
  await click('Confirm resolution');
  expect(api.listForOrder).toHaveBeenCalledTimes(2);
});

test('renders nothing when the order has no reported problems', async () => {
  await act(async () => { root.render(<OrderSiteIssuesPanel lang="en" order={{ id: 77 }} api={{ listForOrder: jest.fn().mockResolvedValue([]), resolve: jest.fn() }} />); await flush(); });
  expect(host.querySelector('[data-order-site-issues]')).toBeNull();
});

test('the open list links each problem to its order', async () => {
  const api = { listOpen: jest.fn().mockResolvedValue([{ ...open, serviceOrderId: 77, orderReference: 'SO-77', city: 'Dammam' }]) };
  await act(async () => { root.render(<OpenSiteIssuesPanel lang="en" ordersPath="/operations-manager/orders" api={api} />); await flush(); });
  expect(host.querySelector('a').getAttribute('href')).toBe('/operations-manager/orders/77');
  expect(host.textContent).toContain('Open site problems (1)');
  expect(host.textContent).toContain('Missing parts or equipment');
});

test('the API module calls the agreed endpoints with the idempotency key', async () => {
  const client = { post: jest.fn().mockResolvedValue({ data: { issue: { id: 1 } } }), get: jest.fn().mockResolvedValue({ data: { issues: [] } }) };
  const api = createSiteIssuesApi(client);
  await api.report('ORD-77', { category: 'site_not_ready', note: '' }, 'key-1');
  expect(client.post).toHaveBeenCalledWith('/technician/orders/77/site-issues', { category: 'site_not_ready', note: '' }, { headers: { 'Idempotency-Key': 'key-1' } });
  await api.listForOrder(77);
  expect(client.get).toHaveBeenCalledWith('/operations/orders/77/site-issues', { signal: undefined });
  await api.listOpen({ limit: 20 });
  expect(client.get).toHaveBeenCalledWith('/operations/site-issues', { params: { limit: 20 }, signal: undefined });
  await api.resolve(5, 'Done');
  expect(client.post).toHaveBeenCalledWith('/operations/site-issues/5/resolve', { resolutionNote: 'Done' });
});
