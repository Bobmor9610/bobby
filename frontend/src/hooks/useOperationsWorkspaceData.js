import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import coreRepository from '../repositories/coreRepository';
import { addDaysToDateString } from '../utils/operations/workspace';
import { createAsyncStateGuard } from '../utils/asyncStateGuard';
import { subscribeToOperationsUpdates } from '../utils/operations/events';

const BOARD_STATUS_FILTER = 'pending,scheduled,in_transit,suspended,completed,return_request';
const OPERATIONS_DASHBOARD_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

export default function useOperationsWorkspaceData({ lang, operationalDate, ordersPageSize, tomorrowDate }) {
  const [loading, setLoading] = useState(true);
  const [dashboard, setDashboardState] = useState(null);
  const [syncStatus, setSyncStatus] = useState('idle');
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [assignmentReviewQueue, setAssignmentReviewQueue] = useState([]);
  const loadingRef = useRef(false);
  const queuedRefreshRef = useRef(false);
  const refreshTimerRef = useRef(null);
  const rateLimitedUntilRef = useRef(0);
  const dashboardStateGuardRef = useRef(createAsyncStateGuard());
  const setDashboard = useCallback((nextDashboard) => {
    dashboardStateGuardRef.current.markMutation();
    setDashboardState(nextDashboard);
  }, []);
  const setRateLimitedFor = useCallback((durationMs) => {
    rateLimitedUntilRef.current = Date.now() + Number(durationMs || 0);
  }, []);

  const load = useCallback(async (silent = false) => {
    if (Date.now() < rateLimitedUntilRef.current) return;
    if (loadingRef.current) {
      queuedRefreshRef.current = true;
      return;
    }

    try {
      loadingRef.current = true;
      queuedRefreshRef.current = false;
      const requestToken = dashboardStateGuardRef.current.beginRequest();
      setSyncStatus('syncing');
      if (!silent) setLoading(true);

      const fetchDateOrders = (date) => coreRepository.operations.listOrdersForDate(date, {
        pageSize: ordersPageSize,
        status: BOARD_STATUS_FILTER,
        sortBy: 'scheduledDate',
        sortDir: 'asc',
      });

      const [dashboardResponse, todayResponse] = await Promise.all([
        coreRepository.operations.getDashboard({ includeOrders: false }),
        fetchDateOrders(operationalDate),
      ]);
      if (!dashboardStateGuardRef.current.canApply(requestToken)) {
        setSyncStatus('idle');
        return;
      }
      const todayOrders = todayResponse.orders || todayResponse.items || [];
      setDashboardState({
        ...(dashboardResponse || {}),
        orders: todayOrders,
        ordersPage: {
          page: 1,
          pageSize: ordersPageSize,
          total: Number(todayResponse.total || 0),
          totalPages: Number(todayResponse.totalPages || 0),
          hasMore: Boolean(todayResponse.hasMore),
        },
      });
      setLastUpdatedAt(new Date());

      const [tomorrowResponse, reviewResponse, returnOrders] = await Promise.all([
        fetchDateOrders(tomorrowDate),
        coreRepository.operations.getAssignmentReview({ dateFrom: operationalDate, dateTo: addDaysToDateString(operationalDate, 6), limit: 80 }),
        coreRepository.operations.listOpenReturns({ pageSize: 200, maxPages: 8 }),
      ]);
      if (!dashboardStateGuardRef.current.canApply(requestToken)) {
        setSyncStatus('idle');
        return;
      }
      const ordersById = new Map([
        ...todayOrders,
        ...(tomorrowResponse.orders || tomorrowResponse.items || []),
        ...(returnOrders || []),
      ].map((order) => [String(order.id), order]));
      setAssignmentReviewQueue(reviewResponse.orders || reviewResponse.items || []);
      setDashboardState((current) => ({
        ...(current || dashboardResponse || {}),
        orders: Array.from(ordersById.values()),
        ordersPage: {
          page: 1,
          pageSize: ordersPageSize,
          total: Number(todayResponse.total || 0) + Number(tomorrowResponse.total || 0),
          totalPages: Math.max(Number(todayResponse.totalPages || 0), Number(tomorrowResponse.totalPages || 0)),
          hasMore: Boolean(todayResponse.hasMore || tomorrowResponse.hasMore),
        },
      }));
      setSyncStatus('synced');
    } catch (error) {
      if (Number(error?.response?.status || 0) === 429) rateLimitedUntilRef.current = Date.now() + 15000;
      setSyncStatus('error');
      if (!silent) toast.error(error?.response?.data?.message || error.message || (lang === 'ar' ? 'تعذر تحميل واجهة مدير العمليات.' : 'Unable to load operations workspace'));
    } finally {
      loadingRef.current = false;
      if (!silent) setLoading(false);
      if (queuedRefreshRef.current) {
        queuedRefreshRef.current = false;
        window.setTimeout(() => load(true), 250);
      }
    }
  }, [lang, operationalDate, ordersPageSize, tomorrowDate]);

  useEffect(() => {
    load();
    const scheduleLoad = () => {
      if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = window.setTimeout(() => { refreshTimerRef.current = null; load(true); }, 600);
    };
    const unsubscribe = subscribeToOperationsUpdates(scheduleLoad, { includeDate: true, includeStorage: true });
    const intervalId = window.setInterval(() => load(true), OPERATIONS_DASHBOARD_REFRESH_INTERVAL_MS);
    return () => {
      unsubscribe();
      window.clearInterval(intervalId);
      if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current);
    };
  }, [load]);

  return { assignmentReviewQueue, dashboard, lastUpdatedAt, load, loading, setDashboard, setRateLimitedFor, syncStatus };
}
