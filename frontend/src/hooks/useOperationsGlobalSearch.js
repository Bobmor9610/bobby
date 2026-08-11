import { useCallback, useRef, useState } from 'react';
import coreRepository from '../repositories/coreRepository';

const GLOBAL_SEARCH_PAGE_SIZE = 25;

const createEmptySearchResult = () => ({
  items: [],
  page: 1,
  total: 0,
  totalPages: 0,
});

export default function useOperationsGlobalSearch() {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(createEmptySearchResult);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hasSearched, setHasSearched] = useState(false);
  const requestIdRef = useRef(0);

  const runSearch = useCallback(async (requestedPage = 1) => {
    const search = String(query || '').trim();
    if (!search) {
      requestIdRef.current += 1;
      setResult(createEmptySearchResult());
      setHasSearched(false);
      setError('');
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setError('');
    setHasSearched(true);

    try {
      const data = await coreRepository.orders.list({
        page: Math.max(1, Number(requestedPage) || 1),
        pageSize: GLOBAL_SEARCH_PAGE_SIZE,
        search,
        sortBy: 'updatedAt',
        sortDir: 'desc',
        includeTotal: true,
      });
      if (requestId !== requestIdRef.current) return;
      const items = data.orders || data.items || [];
      const total = Number.isFinite(Number(data.total)) ? Number(data.total) : items.length;
      const page = Math.max(1, Number(data.page || requestedPage) || 1);
      const totalPages = Math.max(0, Number(data.totalPages) || Math.ceil(total / GLOBAL_SEARCH_PAGE_SIZE));
      setResult({ items, page, total, totalPages });
    } catch (searchError) {
      if (requestId !== requestIdRef.current) return;
      setResult(createEmptySearchResult());
      setError(searchError?.response?.data?.message || searchError?.message || 'Unable to search orders');
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [query]);

  const handleSubmit = useCallback((event) => {
    event?.preventDefault?.();
    runSearch(1);
  }, [runSearch]);

  const clearSearch = useCallback(() => {
    requestIdRef.current += 1;
    setQuery('');
    setResult(createEmptySearchResult());
    setHasSearched(false);
    setLoading(false);
    setError('');
  }, []);

  return {
    clearSearch,
    error,
    handleSubmit,
    hasSearched,
    loading,
    query,
    result,
    runSearch,
    setQuery,
  };
}
