import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianSiteIssueCard from './TechnicianSiteIssueCard';

jest.mock('../../services/api', () => ({ __esModule: true, default: {} }));
// jsdom lacks Web Crypto; browsers provide it. Same approach as AdditionalWorkForm.test.jsx.
Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true });

global.IS_REACT_ACT_ENVIRONMENT = true;
let host; let root;
const setValue = (element, value) => act(() => {
  const proto = element.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
  element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});
const click = (text) => act(async () => { Array.from(host.querySelectorAll('button')).find((b) => b.textContent === text).click(); });
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

// Owner decision 2026-11-12: technicians report site problems instead of rescheduling.
test('is hidden for closed orders', () => {
  const renderStatus = (status) => act(() => root.render(<TechnicianSiteIssueCard lang="en" order={{ id: 7, status }} api={{ report: jest.fn() }} />));
  renderStatus('completed');
  expect(host.querySelector('[data-site-issue-card]')).toBeNull();
  renderStatus('canceled');
  expect(host.querySelector('[data-site-issue-card]')).toBeNull();
});

test('requires a category, and a note for other', async () => {
  const api = { report: jest.fn() };
  act(() => root.render(<TechnicianSiteIssueCard lang="en" order={{ id: 7, status: 'scheduled' }} api={api} />));
  await click('Report a problem');
  await click('Send report');
  expect(host.querySelector('[role="alert"]').textContent).toContain('Choose the problem type');
  setValue(host.querySelector('[name="siteIssueCategory"]'), 'other');
  await click('Send report');
  expect(host.querySelector('[role="alert"]').textContent).toContain('required');
  expect(api.report).not.toHaveBeenCalled();
});

test('sends the report and reuses the same idempotency key when retrying after a failure', async () => {
  const api = { report: jest.fn().mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce({ id: 1 }) };
  act(() => root.render(<TechnicianSiteIssueCard lang="en" order={{ id: 7, status: 'in_transit' }} api={api} />));
  await click('Report a problem');
  setValue(host.querySelector('[name="siteIssueCategory"]'), 'customer_unreachable');
  setValue(host.querySelector('[name="siteIssueNote"]'), '  No answer at the door  ');
  await click('Send report');
  expect(host.querySelector('[role="alert"]').textContent).toContain('Network Error');
  await click('Send report');
  expect(api.report).toHaveBeenCalledTimes(2);
  const [first, second] = api.report.mock.calls;
  expect(first[0]).toBe(7);
  expect(first[1]).toEqual({ category: 'customer_unreachable', note: 'No answer at the door' });
  expect(first[2]).toMatch(/^[0-9a-f-]{36}$/);
  expect(second[2]).toBe(first[2]);
  expect(host.querySelector('[role="status"]').textContent).toContain('sent to operations and customer service');
});

test('a new report gets a new key', async () => {
  const api = { report: jest.fn().mockResolvedValue({ id: 1 }) };
  act(() => root.render(<TechnicianSiteIssueCard lang="en" order={{ id: 7, status: 'scheduled' }} api={api} />));
  for (let i = 0; i < 2; i += 1) {
    await click('Report a problem');
    setValue(host.querySelector('[name="siteIssueCategory"]'), 'site_not_ready');
    await click('Send report');
  }
  expect(api.report.mock.calls[0][2]).not.toBe(api.report.mock.calls[1][2]);
});
