import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import useProjectQuery from './useProjectQuery';

global.IS_REACT_ACT_ENVIRONMENT = true;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((nextResolve, nextReject) => { resolve = nextResolve; reject = nextReject; });
  return { promise, reject, resolve };
}

function Harness({ load, projectId }) {
  const query = useProjectQuery(load, [projectId]);
  return <output data-loading={String(query.loading)}>{query.data?.label || query.error?.message || ''}</output>;
}

test('aborts the previous generation and ignores its stale response', async () => {
  const requests = [];
  const load = jest.fn((signal, projectId) => {
    const pending = deferred();
    requests.push({ pending, projectId, signal });
    return pending.promise;
  });
  const container = document.createElement('div');
  const root = createRoot(container);

  await act(async () => root.render(<Harness load={load} projectId={1} />));
  await act(async () => root.render(<Harness load={load} projectId={2} />));

  expect(requests[0].signal.aborted).toBe(true);
  await act(async () => requests[1].pending.resolve({ label: 'new' }));
  await act(async () => requests[0].pending.resolve({ label: 'old' }));
  expect(container.textContent).toBe('new');
  await act(async () => root.unmount());
});

test('keeps current data visible when an explicit refresh fails', async () => {
  const load = jest.fn()
    .mockResolvedValueOnce({ label: 'saved' })
    .mockRejectedValueOnce(new Error('offline'));
  let query;
  function RetryHarness() {
    query = useProjectQuery(load, ['stable']);
    return <output>{query.data?.label || ''}</output>;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => { root.render(<RetryHarness />); await Promise.resolve(); });
  await act(async () => { await query.reload(); });
  expect(container.textContent).toBe('saved');
  expect(query.error.message).toBe('offline');
  await act(async () => root.unmount());
});
