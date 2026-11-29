import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import WorkspaceAssistant from './WorkspaceAssistant';

global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
let container; let root;

const render = async (props) => { await act(async () => { root.render(<WorkspaceAssistant {...props} />); await flush(); }); };
const type = async (value) => {
  const area = container.querySelector('textarea');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(area, value);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const submit = async () => {
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
};

beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

it('sends the question with the page and shows a plain-text answer with sources', async () => {
  const api = { ask: jest.fn().mockResolvedValue({ answer: '1. Open <b>it</b>\n2. Save', sources: [{ id: 'page-cs-orders', title: 'Orders' }], remainingToday: 7 }) };
  await render({ api, lang: 'en', pageKey: 'cs-orders' });
  expect(container.querySelector('button[type="submit"]').disabled).toBe(true);
  await type('How do I add an order?');
  await submit();
  expect(api.ask).toHaveBeenCalledWith({ question: 'How do I add an order?', locale: 'en', page: 'cs-orders' });
  const text = container.querySelector('.workspace-assistant-text');
  expect(text.textContent).toBe('1. Open <b>it</b>\n2. Save');
  expect(text.querySelector('b')).toBeNull();
  expect(container.textContent).toContain('Orders');
  expect(container.textContent).toContain('Questions left today: 7');
});

it('shows the server error in the interface language', async () => {
  const api = { ask: jest.fn().mockRejectedValue({ response: { data: { code: 'ASSISTANT_DAILY_LIMIT' } } }) };
  await render({ api, lang: 'ar' });
  await type('سؤال');
  await submit();
  expect(container.querySelector('[role="alert"]').textContent).toMatch(/حد الأسئلة اليومي/);
});
