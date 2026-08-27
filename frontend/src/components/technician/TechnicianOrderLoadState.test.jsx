import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianOrderLoadState from './TechnicianOrderLoadState';

global.IS_REACT_ACT_ENVIRONMENT = true;

test('keeps network/list errors visible with an explicit retry', () => {
  const host = document.createElement('div'); const root = createRoot(host); const retry = jest.fn();
  act(() => root.render(<TechnicianOrderLoadState error={new Error('offline')} labels={{ retry: 'Retry', listError: 'Could not refresh' }} onRetry={retry} />));
  expect(host.querySelector('[role="alert"]').textContent).toContain('Could not refresh');
  act(() => host.querySelector('button').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(retry).toHaveBeenCalledTimes(1); act(() => root.unmount());
});

test.each([[401, 'Sign in'], [403, 'Not allowed'], [404, 'Not found'], [503, 'Could not load']])('renders detail status %s distinctly', (status, expected) => {
  const host = document.createElement('div'); const root = createRoot(host);
  act(() => root.render(<TechnicianOrderLoadState detail error={{ response: { status } }} labels={{ unauthorized: 'Sign in', forbidden: 'Not allowed', notFound: 'Not found', detailError: 'Could not load', retry: 'Retry' }} onRetry={() => {}} />));
  expect(host.textContent).toContain(expected); act(() => root.unmount());
});
