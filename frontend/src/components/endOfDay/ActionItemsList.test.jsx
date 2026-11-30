import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import ActionItemsList from './ActionItemsList';

test('lists open actions and closes one', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const onClose = jest.fn().mockResolvedValue({});
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<div className="reports-ui"><ActionItemsList lang="en" onClose={onClose}
    items={[{ id: 1, status: 'open', correctiveAction: 'Call customer', responsiblePerson: 'Ali', followUpDate: '2026-11-29' }, { id: 2, status: 'done', correctiveAction: 'Done one' }]} /></div>));
  expect(host.textContent).toContain('Call customer');
  expect(host.querySelectorAll('button')).toHaveLength(1);
  await act(async () => host.querySelector('button').click());
  expect(onClose).toHaveBeenCalledWith(1);
  act(() => root.unmount());
});

test('shows an empty message when there are no actions', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<ActionItemsList lang="en" items={[]} />));
  expect(host.textContent).toContain('No open actions.');
  act(() => root.unmount());
});
