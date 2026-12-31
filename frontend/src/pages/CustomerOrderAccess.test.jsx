import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerOrderAccess from './CustomerOrderAccess';

it('starts a fresh verification when a second order link opens in the same tab', async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const element = document.createElement('div');
  const root = createRoot(element);
  const first = 'a'.repeat(64);
  const second = 'b'.repeat(64);
  const previousFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ challengeId: 'fixture' }) });
  try {
    window.history.replaceState(null, '', '/customer/access#' + first);
    await act(async () => root.render(<CustomerOrderAccess />));
    await act(async () => element.querySelector('button').click());
    expect(element.querySelector('input')).not.toBeNull();
    window.history.replaceState(null, '', '/customer/access#' + second);
    await act(async () => window.dispatchEvent(new Event('hashchange')));
    expect(element.querySelector('input')).toBeNull();
    expect(window.location.hash).toBe('');
    await act(async () => element.querySelector('button').click());
    expect(global.fetch.mock.calls.map(([, options]) => JSON.parse(options.body).link)).toEqual([first, second]);
  } finally {
    await act(async () => root.unmount());
    global.fetch = previousFetch;
    window.history.replaceState(null, '', '/');
    global.IS_REACT_ACT_ENVIRONMENT = false;
  }
});
