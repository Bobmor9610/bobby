import { attachOperationsWorkspaceRefresh, getOperationsWorkspaceReadPlan, loadOperationsWorkspaceSnapshot } from './useOperationsWorkspaceData';

const createRepository = () => ({
  getDashboard: jest.fn(async () => ({ technicians: [{ id: 1 }] })),
  getReferenceData: jest.fn(async () => ({ technicians: [{ id: 1 }], areas: [] })),
  getAssignmentReview: jest.fn(async () => ({ orders: [{ id: 30 }] })),
  listOpenReturns: jest.fn(async () => [{ id: 40 }]),
  listOrdersForDate: jest.fn(async (date) => ({ orders: [{ id: date.endsWith('20') ? 20 : 21 }] })),
});

test.each([
  ['assignments', { dates: 2, reference: 1, review: 1, returns: 0 }],
  ['teams', { dates: 2, reference: 1, review: 0, returns: 0 }],
  ['returns', { dates: 0, reference: 0, review: 0, returns: 1 }],
  ['follow-up', { dates: 2, reference: 0, review: 0, returns: 1 }],
])('loads only the endpoints required by the %s route', async (workspaceView, expected) => {
  const repository = createRepository();
  const snapshot = await loadOperationsWorkspaceSnapshot({
    operationalDate: '2026-08-20',
    ordersPageSize: 50,
    repository,
    tomorrowDate: '2026-08-21',
    workspaceView,
  });

  expect(repository.getDashboard).not.toHaveBeenCalled();
  expect(repository.getReferenceData).toHaveBeenCalledTimes(expected.reference);
  expect(repository.listOrdersForDate).toHaveBeenCalledTimes(expected.dates);
  expect(repository.getAssignmentReview).toHaveBeenCalledTimes(expected.review);
  expect(repository.listOpenReturns).toHaveBeenCalledTimes(expected.returns);
  expect(snapshot.dashboard.orders).toEqual(expect.any(Array));
});

test('dashboard route is inactive because its focused hooks own dashboard reads', async () => {
  const repository = createRepository();
  expect(getOperationsWorkspaceReadPlan('dashboard')).toEqual(expect.objectContaining({ active: false }));
  const snapshot = await loadOperationsWorkspaceSnapshot({ repository, workspaceView: 'dashboard' });
  expect(snapshot).toEqual({ assignmentReviewQueue: [], dashboard: null });
  expect(Object.values(repository).every((method) => method.mock.calls.length === 0)).toBe(true);
});

test('refreshes only from an operations event and never schedules interval polling', () => {
  jest.useFakeTimers();
  const load = jest.fn();
  const intervalSpy = jest.spyOn(window, 'setInterval');
  const cleanup = attachOperationsWorkspaceRefresh({ load });

  jest.advanceTimersByTime(30 * 60 * 1000);
  expect(load).not.toHaveBeenCalled();
  expect(intervalSpy).not.toHaveBeenCalled();

  window.dispatchEvent(new Event('operations-updated'));
  jest.advanceTimersByTime(600);
  expect(load).toHaveBeenCalledWith(true);
  cleanup();
});
