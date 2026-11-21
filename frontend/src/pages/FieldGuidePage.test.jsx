import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import FieldGuidePage from './FieldGuidePage';

jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));
jest.mock('../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
let container; let root;

const guide = {
  version: 1, title: 'Guide', requiresAcknowledgement: true, changeNote: 'first', publishedAt: '2026-11-21T09:57:00Z', publishedByName: 'Ops',
  sections: [{ id: 'deductions', category: 'deductions', title: { ar: 'الخصومات', en: 'Deductions' }, body: { ar: 'نص' } }],
};
const makeApi = (overrides = {}) => ({
  readAdmin: jest.fn().mockResolvedValue({ current: guide, versions: [{ version: 1, title: 'Guide', publishedAt: guide.publishedAt, acknowledgementCount: 1 }] }),
  publish: jest.fn().mockResolvedValue({ guide: { ...guide, version: 2 } }),
  readAcknowledgements: jest.fn().mockResolvedValue({ technicians: [{ userId: 2, name: 'Tech B', acknowledgedAt: null }, { userId: 1, name: 'Tech A', acknowledgedAt: '2026-11-21T10:00:00Z' }] }),
  ...overrides,
});
const render = async (props) => { await act(async () => { root.render(<FieldGuidePage {...props} />); await flush(); }); };
const click = async (element) => { await act(async () => { element.dispatchEvent(new MouseEvent('click', { bubbles: true })); await flush(); }); };
const button = (text) => [...container.querySelectorAll('button')].find((b) => b.textContent.includes(text));
const setValue = async (element, value) => {
  const proto = element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })); });
};

beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

it('shows the current version, history and acceptances with pending technicians first', async () => {
  const api = makeApi();
  await render({ api });
  expect(container.textContent).toContain('Current version: Guide');
  expect(container.textContent).toContain('Accepted: 1');
  await click(button('Acceptances'));
  expect(api.readAcknowledgements).toHaveBeenCalledWith(1, expect.any(Object));
  expect(container.textContent).toContain('1 of 2 technicians accepted');
  expect(container.textContent.indexOf('Tech B')).toBeLessThan(container.textContent.indexOf('Tech A'));
});

it('publishes a new version from the current one only after confirmation', async () => {
  const api = makeApi();
  const confirm = jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  await render({ api, confirm });
  await click(button('New version'));
  expect(container.textContent).toContain('Editing version 2');
  await setValue(container.querySelectorAll('textarea')[0], 'Updated deduction amounts');
  await click(button('Publish version'));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(api.publish).not.toHaveBeenCalled();
  await click(button('Publish version'));
  expect(api.publish).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 1, title: 'Guide', changeNote: 'Updated deduction amounts' }));
  expect(container.textContent).toContain('Version 2 was published.');
});

it('blocks publishing invalid content and explains why', async () => {
  const api = makeApi({ readAdmin: jest.fn().mockResolvedValue({ current: null, versions: [] }) });
  const confirm = jest.fn();
  await render({ api, confirm });
  expect(container.textContent).toContain('No version has been published yet');
  await click(button('New version'));
  await click(button('Publish version'));
  expect(confirm).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Write the guide title.');
  expect(container.textContent).toContain('Section 1: the Arabic title is required.');
});

it('keeps the draft and shows the conflict message when someone published first', async () => {
  const api = makeApi({ publish: jest.fn().mockRejectedValue({ response: { status: 409, data: { code: 'FIELD_GUIDE_VERSION_CONFLICT' } } }) });
  await render({ api, confirm: () => true });
  await click(button('New version'));
  await click(button('Publish version'));
  expect(container.textContent).toContain('A newer version was published while you were editing');
  expect(container.textContent).toContain('Editing version 2');
});

it('shows server UTC instants in local time', () => {
  const { formatDate } = require('./FieldGuidePage');
  const instant = '2026-11-21T08:05:00Z';
  const local = new Date(instant);
  const pad = (n) => String(n).padStart(2, '0');
  expect(formatDate(instant)).toBe(`${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())} ${pad(local.getHours())}:${pad(local.getMinutes())}`);
  expect(formatDate('')).toBe('—');
  expect(formatDate('not a date')).toBe('—');
});
