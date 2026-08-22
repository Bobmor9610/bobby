import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import coreRepository from '../repositories/coreRepository';
import { addDaysToDateString } from '../utils/operations/workspace';
import { createAsyncStateGuard } from '../utils/asyncStateGuard';
import { createOperationsEventOriginGuard, subscribeToOperationsUpdates } from '../utils/operations/events';

const BOARD_STATUS_FILTER = 'pending,scheduled,in_transit,suspended,completed,return_request';

const READ_PLANS = Object.freeze({
  assignments: Object.freeze({ active: true, reference: true, today: true, tomorrow: true, assignmentReview: true, returns: false }),
  teams: Object.freeze({ active: true, reference: true, today: true, tomorrow: true, assignmentReview: false, returns: false }),
  returns: Object.freeze({ active: true, reference: false, today: false, tomorrow: false, assignmentReview: false, returns: true }),
  'follow-up': Object.freeze({ active: true, reference: false, today: true, tomorrow: true, assignmentReview: false, returns: true }),
});
const INACTIVE_PLAN = Object.freeze({ active: false, reference: false, today: false, tomorrow: false, assignmentReview: false, returns: false });

export const getOperationsWorkspaceReadPlan = (workspaceView) => READ_PLANS[workspaceView] || INACTIVE_PLAN;

const readOrders = (response) => response?.orders || response?.items || [];

export async function loadOperationsWorkspaceSnapshot({
  operationalDate = '',
  ordersPageSize = 50,
  repository = coreRepository.operations,
  tomorrowDate = '',
  workspaceView = 'dashboard',
} = {}) {
  const plan = getOperationsWorkspaceReadPlan(workspaceView);
  if (!plan.active) return { assignmentReviewQueue: [], dashboard: null };

  const fetchDateOrders = (date) => repository.listOrdersForDate(date, {
    pageSize: ordersPageSize,
    status: BOARD_STATUS_FILTER,
    sortBy: 'scheduledDate',
    sortDir: 'asc',
  });
  const referencePromise = plan.reference ? repository.getReferenceData() : Promise.resolve({});
  const todayPromise = plan.today ? fetchDateOrders(operationalDate) : Promise.resolve(null);
  const tomorrowPromise = plan.tomorrow ? fetchDateOrders(tomorrowDate) : Promise.resolve(null);
  const reviewPromise = plan.assignmentReview
    ? repository.getAssignmentReview({ dateFrom: operationalDate, dateTo: addDaysToDateString(operationalDate, 6), limit: 80 })
    : Promise.resolve(null);
  const returnsPromise = plan.returns
    ? repository.listOpenReturns({ pageSize: 100, maxPages: 8 })
    : Promise.resolve(null);

  const [referenceResponse, todayResponse, tomorrowResponse, reviewResponse, returnOrders] = await Promise.all([
    referencePromise, todayPromise, tomorrowPromise, reviewPromise, returnsPromise,
  ]);
  const todayOrders = readOrders(todayResponse);
  const tomorrowOrders = readOrders(tomorrowResponse);
  const ordersById = new Map(
    [...todayOrders, ...tomorrowOrders, ...(returnOrders || [])]
      .filter((order) => order?.id)
      .map((order) => [String(order.id), order])
  );

  return {
    assignmentReviewQueue: readOrders(reviewResponse),
    dashboard: {
      technicians: Array.isArray(referenceResponse?.technicians) ? referenceResponse.technicians : [],
      areas: Array.isArray(referenceResponse?.areas) ? referenceResponse.areas : [],
      orders: Array.from(ordersById.values()),
      ordersPage: {
        page: 1,
        pageSize: Math.min(100, Math.max(1, Number(ordersPageSize) || 50)),
        total: Number(todayResponse?.total || 0) + Number(tomorrowResponse?.total || 0),
        totalPages: Math.max(Number(todayResponse?.totalPages || 0), Number(tomorrowResponse?.totalPages || 0)),
        hasMore: Boolean(todayResponse?.hasMore || tomorrowResponse?.hasMore),
      },
    },
  };
}

export function attachOperationsWorkspaceRefresh({ load, shouldIgnoreEvent, windowObject = window }) {
  let timerId = null;
  const scheduleLoad = () => {
    if (timerId !== null) windowObject.clearTimeout(timerId);
    timerId = windowObject.setTimeout(() => {
      timerId = null;
      load(true);
    }, 600);
  };
  const unsubscribe = subscribeToOperationsUpdates(scheduleLoad, {
    includeDate: true,
    includeStorage: true,
    shouldIgnoreEvent,
  });
  return () => {
    unsubscribe();
    if (timerId !== null) windowObject.clearTimeout(timerId);
    timerId = null;
  };
}

export default function useOperationsWorkspaceData({
  enabled = true,
  lang,
  operationalDate,
  ordersPageSize,
  tomorrowDate,
  workspaceView = 'dashboard',
}) {
  const active = Boolean(enabled && getOperationsWorkspaceReadPlan(workspaceView).active);
  const [loading, setLoading] = useState(active);
  const [dashboard, setDashboardState] = useState(null);
  const [syncStatus, setSyncStatus] = useState('idle');
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [assignmentReviewQueue, setAssignmentReviewQueue] = useState([]);
  const loadingRef = useRef(false);
  const queuedRefreshRef = useRef(null);
  const rateLimitedUntilRef = useRef(0);
  const dashboardStateGuardRef = useRef(createAsyncStateGuard());
  const eventOriginGuardRef = useRef(createOperationsEventOriginGuard());
  const setDashboard = useCallback((nextDashboard) => {
    dashboardStateGuardRef.current.markMutation();
    setDashboardState(nextDashboard);
  }, []);
  const setRateLimitedFor = useCallback((durationMs) => {
    rateLimitedUntilRef.current = Date.now() + Number(durationMs || 0);
  }, []);
  const suppressUpdateOrigin = useCallback((token) => eventOriginGuardRef.current.remember(token), []);

  const load = useCallback(async (silent = false) => {
    if (!active || Date.now() < rateLimitedUntilRef.current) return;
    if (loadingRef.current) {
      queuedRefreshRef.current = () => load(true);
      return;
    }
    try {
      loadingRef.current = true;
      queuedRefreshRef.current = null;
      const requestToken = dashboardStateGuardRef.current.beginRequest();
      setSyncStatus('syncing');
      if (!silent) setLoading(true);
      const snapshot = await loadOperationsWorkspaceSnapshot({ operationalDate, ordersPageSize, tomorrowDate, workspaceView });
      if (!dashboardStateGuardRef.current.canApply(requestToken)) {
        setSyncStatus('idle');
        return;
      }
      setAssignmentReviewQueue(snapshot.assignmentReviewQueue);
      setDashboardState(snapshot.dashboard);
      setLastUpdatedAt(new Date());
      setSyncStatus('synced');
    } catch (error) {
      if (Number(error?.response?.status || 0) === 429) rateLimitedUntilRef.current = Date.now() + 15000;
      setSyncStatus('error');
      if (!silent) toast.error(error?.response?.data?.message || error.message || (lang === 'ar' ? 'تعذر تحميل واجهة مدير العمليات.' : 'Unable to load operations workspace'));
    } finally {
      loadingRef.current = false;
      if (!silent) setLoading(false);
      if (queuedRefreshRef.current) {
        const queuedLoad = queuedRefreshRef.current;
        queuedRefreshRef.current = null;
        window.setTimeout(queuedLoad, 250);
      }
    }
  }, [active, lang, operationalDate, ordersPageSize, tomorrowDate, workspaceView]);

  useEffect(() => {
    const stateGuard = dashboardStateGuardRef.current;
    if (!active) {
      stateGuard.markMutation();
      setDashboardState(null);
      setAssignmentReviewQueue([]);
      setLoading(false);
      setSyncStatus('idle');
      return undefined;
    }
    load();
    const detachRefresh = attachOperationsWorkspaceRefresh({
      load,
      shouldIgnoreEvent: eventOriginGuardRef.current.shouldIgnore,
    });
    return () => {
      stateGuard.markMutation();
      detachRefresh();
    };
  }, [active, load]);

  return { assignmentReviewQueue, dashboard, lastUpdatedAt, load, loading, setDashboard, setRateLimitedFor, suppressUpdateOrigin, syncStatus };
}
