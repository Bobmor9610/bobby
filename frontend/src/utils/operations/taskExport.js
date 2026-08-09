export const TASK_EXPORT_PAGE_SIZE = 40;
export const TASK_EXPORT_MAX_PAGES = 10;

export const fetchBoundedTaskExport = (repository, state) => repository.operations.listOrdersForDateRange({
  dateFrom: state.activeDate,
  dateTo: state.activeDate,
  maxPages: TASK_EXPORT_MAX_PAGES,
  pageSize: TASK_EXPORT_PAGE_SIZE,
  sortBy: state.sortBy,
  sortDir: state.sortDir,
  status: state.status === 'all' ? '' : state.status,
});
