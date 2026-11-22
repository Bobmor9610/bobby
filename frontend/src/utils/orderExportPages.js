const incomplete = (code) => Object.assign(new Error(code), { code });

// Collect before creating a file. Never return a successful partial export.
export async function collectOrderExport({ fetchPage, pagination = 'cursor', maxPages = 20 }) {
  const limit = Math.min(20, Math.max(1, Math.floor(Number(maxPages) || 20)));
  const orders = new Map();
  const cursors = new Set();
  let cursor = '';
  for (let page = 1; page <= limit; page += 1) {
    const data = await fetchPage({ page, cursor });
    const rows = data?.orders || data?.items;
    const hasMore = pagination === 'page' ? data?.pagination?.hasMore : data?.hasMore;
    if (!Array.isArray(rows) || typeof hasMore !== 'boolean') throw incomplete('ORDER_EXPORT_PAGINATION_INVALID');
    const before = orders.size;
    for (const order of rows) {
      const key = String(order?.id || order?.soId || order?.requestNumber || '').trim();
      if (!key) throw incomplete('ORDER_EXPORT_PAGINATION_INVALID');
      orders.set(key, order);
    }
    if (page > 1 && orders.size === before) throw incomplete('ORDER_EXPORT_PAGINATION_INVALID');
    // Technician reads cap their merge window at1000. A full last allowed page
    // cannot distinguish an exact boundary from a truncated larger result.
    const pageSize = Number(data?.pagination?.pageSize || 50);
    if (pagination === 'page' && page === limit && rows.length >= pageSize) throw incomplete('ORDER_EXPORT_LIMIT_EXCEEDED');
    if (!hasMore) return [...orders.values()];
    if (page === limit) throw incomplete('ORDER_EXPORT_LIMIT_EXCEEDED');
    if (pagination === 'cursor') {
      const next = String(data.nextCursor || data.pagination?.nextCursor || '');
      if (!next || next === cursor || cursors.has(next)) throw incomplete('ORDER_EXPORT_CURSOR_INVALID');
      cursors.add(next);
      cursor = next;
    }
  }
  throw incomplete('ORDER_EXPORT_LIMIT_EXCEEDED');
}

export function orderExportErrorMessage(error, lang, fallback) {
  if (error?.code === 'ORDER_EXPORT_LIMIT_EXCEEDED') return lang === 'ar'
    ? 'تعذّر ضمان اكتمال التقرير ضمن حد التصدير؛ ضيّق نطاق التاريخ أو المرشحات.'
    : 'Export is too large; narrow the date range or filters.';
  if (['ORDER_EXPORT_CURSOR_INVALID', 'ORDER_EXPORT_PAGINATION_INVALID'].includes(error?.code)) return lang === 'ar'
    ? 'تعذر تحميل جميع صفحات التقرير؛ أعد المحاولة.'
    : 'Unable to load all report pages; retry the export.';
  return error?.message || fallback;
}
