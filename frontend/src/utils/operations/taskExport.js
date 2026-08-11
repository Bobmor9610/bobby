export const TASK_EXPORT_PAGE_SIZE = 40;
export const TASK_EXPORT_MAX_PAGES = 10;

export const fetchBoundedTaskExport = (repository, state) => repository.operations.listOrdersForDateRange({
  dateFrom: state.dateFrom || state.activeDate,
  dateTo: state.dateTo || state.activeDate,
  ...(state.city && state.city !== 'all' ? { city: state.city } : {}),
  maxPages: TASK_EXPORT_MAX_PAGES,
  pageSize: TASK_EXPORT_PAGE_SIZE,
  ...(state.search ? { search: state.search } : {}),
  ...(state.slaRisk ? { slaRisk: true } : {}),
  sortBy: state.sortBy,
  sortDir: state.sortDir,
  status: state.status === 'all' ? '' : state.status,
  ...(state.technician && state.technician !== 'all' ? { technicianId: state.technician } : {}),
});
