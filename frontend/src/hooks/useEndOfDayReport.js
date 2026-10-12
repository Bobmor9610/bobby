import { useCallback, useEffect, useRef, useState } from 'react';
import coreRepository from '../repositories/coreRepository';

const emptyCarryForward = { total: 0, items: [], hasMore: false, nextCursor: '' };

function createIdempotencyKey() {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) return window.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    return (character === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

export default function useEndOfDayReport({ operationalDate, mode = 'end_of_day', pageSize = 40 } = {}) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState(null);
  const requestSequence = useRef(0);
  const activeController = useRef(null);

  const load = useCallback(async ({ silent = false } = {}) => {
    const sequence = requestSequence.current + 1;
    requestSequence.current = sequence;
    activeController.current?.abort();
    const controller = new AbortController();
    activeController.current = controller;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const next = await coreRepository.operations.getDailyReport({
        date: operationalDate,
        mode,
        limit: pageSize,
      }, { signal: controller.signal });
      if (sequence === requestSequence.current && !controller.signal.aborted) setReport(next);
      return next;
    } catch (nextError) {
      if (nextError?.name !== 'AbortError' && sequence === requestSequence.current) setError(nextError);
      return null;
    } finally {
      if (!silent && sequence === requestSequence.current) setLoading(false);
    }
  }, [mode, operationalDate, pageSize]);

  useEffect(() => {
    load();
    return () => activeController.current?.abort();
  }, [load]);

  const loadMoreCarryForward = useCallback(async () => {
    const current = report?.carryForward || emptyCarryForward;
    if (!current.hasMore || !current.nextCursor || loadingMore) return null;
    setLoadingMore(true);
    try {
      const next = await coreRepository.operations.getDailyReport({
        date: operationalDate,
        mode,
        limit: pageSize,
        carryForwardCursor: current.nextCursor,
      });
      setReport((previous) => ({
        ...next,
        carryForward: {
          ...next.carryForward,
          items: [...(previous?.carryForward?.items || []), ...(next?.carryForward?.items || [])],
        },
      }));
      return next;
    } catch (nextError) {
      setError(nextError);
      return null;
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, mode, operationalDate, pageSize, report]);

  const closeDay = useCallback(async ({ title = '', managementActions = [], idempotencyKey = createIdempotencyKey() } = {}) => {
    if (!report?.reportFingerprint) throw new Error('A current report fingerprint is required before closing the day.');
    setClosing(true);
    try {
      return await coreRepository.operations.createEndOfDaySnapshot({
        operationalDate,
        title,
        reportFingerprint: report.reportFingerprint,
        managementActions,
      }, { idempotencyKey });
    } finally {
      setClosing(false);
    }
  }, [operationalDate, report]);

  return { report, loading, loadingMore, closing, error, reload: load, loadMoreCarryForward, closeDay };
}
