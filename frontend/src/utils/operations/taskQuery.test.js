import {
  buildTaskListParams,
  buildTaskFilterReplacement,
  classifyTaskMutation,
  getTaskQueryKey,
  normalizeTaskSearchParams,
  selectWeeklyActiveDay,
} from './taskQuery';

const week = { startDate: '2026-08-10', endDate: '2026-08-16' };

describe('operations task query contract', () => {
  test('normalizes invalid daily filters and emits one canonical URL order', () => {
    const result = normalizeTaskSearchParams(
      'daily',
      new URLSearchParams('unknown=x&sortDir=sideways&search=x&technician=0&status=wat&slaRisk=false&date=bad&city=%00'),
      '2026-08-09'
    );

    expect(result.state).toEqual({
      mode: 'daily',
      activeDate: '2026-08-09',
      dateFrom: '',
      dateTo: '',
      status: 'all',
      technician: 'all',
      technicianIds: '',
      city: 'all',
      cities: '',
      sources: '',
      acTypes: '',
      warehouseReceipt: '',
      slaRisk: false,
      search: '',
      sortBy: 'scheduledDate',
      sortDir: 'asc',
      cursor: '',
    });
    expect(result.canonicalSearch).toBe('date=2026-08-09');
    expect(result.changed).toBe(true);
  });

  test('keeps valid weekly filters in deterministic parameter order', () => {
    const result = normalizeTaskSearchParams(
      'weekly',
      new URLSearchParams('cursor=next&sortDir=desc&city=Riyadh&search=SO-22&technician=unassigned&status=pending&from=2026-08-10&to=2026-08-16&slaRisk=true&sortBy=status'),
      '2026-08-09'
    );

    expect(result.canonicalSearch).toBe(
      'from=2026-08-10&to=2026-08-16&status=pending&technician=unassigned&city=Riyadh&slaRisk=true&search=SO-22&sortBy=status&sortDir=desc&cursor=next'
    );
    expect(result.changed).toBe(true);
    expect(result.state.dateFrom).toBe('2026-08-10');
    expect(result.state.dateTo).toBe('2026-08-16');
  });

  test('replaces a controlled filter canonically and resets cursor navigation', () => {
    const result = buildTaskFilterReplacement({
      canonicalSearch: 'from=2026-08-10&to=2026-08-16&cursor=next',
      mode: 'weekly',
      name: 'search',
      operationalDate: '2026-08-09',
      value: 'SO-22',
    });

    expect(result).toBe('from=2026-08-10&to=2026-08-16&search=SO-22');
  });

  test('builds one bounded server query for the selected weekly range', () => {
    expect(buildTaskListParams({
      mode: 'weekly',
      dateFrom: '2026-08-10',
      dateTo: '2026-08-16',
      status: 'all',
      technician: 'all',
      city: 'all',
      sortBy: 'scheduledDate',
      sortDir: 'asc',
    })).toMatchObject({ dateFrom: '2026-08-10', dateTo: '2026-08-16', pageSize: 50, includeTotal: false });
  });

  test('sends the composed multi-select and warehouse filters to the server', () => {
    expect(buildTaskListParams({
      mode: 'all', dateFrom: '2026-08-01', dateTo: '2026-08-31', status: 'pending,scheduled', technician: 'all', technicianIds: '7,8',
      city: 'all', cities: 'riyadh,jeddah', sources: 'zamil,customer_service', acTypes: 'split,window', warehouseReceipt: 'not_received',
      importMethods: 'manual',
      sortBy: 'updatedAt', sortDir: 'desc',
    })).toMatchObject({
      dateFrom: '2026-08-01', dateTo: '2026-08-31',
      status: 'pending,scheduled', technicianIds: '7,8', cities: 'riyadh,jeddah', sources: 'zamil,customer_service',
      acTypes: 'split,window', importMethods: 'manual', warehouseReceipt: 'not_received',
    });
  });

  test('does not send an inverted all-orders date range', () => {
    const params = buildTaskListParams({
      mode: 'all', dateFrom: '2026-08-31', dateTo: '2026-08-01',
      status: 'all', technician: 'all', city: 'all', sortBy: 'scheduledDate', sortDir: 'desc',
    });
    expect(params).toMatchObject({ dateFrom: '2026-08-31' });
    expect(params).not.toHaveProperty('dateTo');
  });

  test('canonicalizes equivalent multi-status filters to one stable value', () => {
    const result = normalizeTaskSearchParams(
      'daily',
      new URLSearchParams('date=2026-08-09&status=completed,pending,completed'),
      '2026-08-09'
    );

    expect(result.state.status).toBe('pending,completed');
    expect(result.canonicalSearch).toBe('date=2026-08-09&status=pending%2Ccompleted');
  });

  test('selects the operational date whenever it belongs to the week', () => {
    expect(selectWeeklyActiveDay({ days: [] }, week, '2026-08-12')).toBe('2026-08-12');
  });

  test('selects first actionable day before historical days', () => {
    expect(selectWeeklyActiveDay({ days: [
      { date: '2026-08-10', actionable: 0, historical: 3, canceled: 0 },
      { date: '2026-08-11', actionable: 2, historical: 0, canceled: 0 },
    ] }, week, '2026-08-09')).toBe('2026-08-11');
  });

  test('falls back to first historical non-canceled day', () => {
    expect(selectWeeklyActiveDay({ days: [
      { date: '2026-08-12', actionable: 0, historical: 1, canceled: 4 },
      { date: '2026-08-10', actionable: 0, historical: 2, canceled: 0 },
    ] }, week, '2026-08-09')).toBe('2026-08-10');
  });

  test.each([
    [{ days: [{ date: '2026-08-11', actionable: 0, historical: 0, canceled: 3 }] }, 'canceled-only'],
    [{ days: [] }, 'empty'],
  ])('falls back to week start for a %s week', (metadata) => {
    expect(selectWeeklyActiveDay(metadata, week, '2026-08-09')).toBe('2026-08-10');
  });

  test('builds a bounded ordinary page without exact count', () => {
    const state = {
      activeDate: '2026-08-11',
      status: 'pending',
      technician: 'unassigned',
      city: 'Riyadh',
      slaRisk: true,
      search: ' SO-22 ',
      cursor: 'next',
      sortBy: 'status',
      sortDir: 'desc',
      pageSize: 200,
      includeTotal: true,
    };
    const params = buildTaskListParams(state);

    expect(params).toEqual({
      dateFrom: '2026-08-11',
      dateTo: '2026-08-11',
      pageSize: 50,
      includeTotal: false,
      status: 'pending',
      technicianId: 'unassigned',
      city: 'Riyadh',
      slaRisk: true,
      search: 'SO-22',
      cursor: 'next',
      sortBy: 'status',
      sortDir: 'desc',
    });
    expect(getTaskQueryKey(state)).toBe(
      'operations-tasks?dateFrom=2026-08-11&dateTo=2026-08-11&pageSize=50&includeTotal=false&status=pending&technicianId=unassigned&city=Riyadh&slaRisk=true&search=SO-22&cursor=next&sortBy=status&sortDir=desc'
    );
  });

  test('classifies a status change as a refetch even under the all filter', () => {
    const before = { id: 7, taskDate: '2026-08-11', status: 'scheduled', technicianId: 2, city: 'Riyadh', exceedSLA: false, customerName: 'Before' };
    const state = { activeDate: '2026-08-11', status: 'all', technician: 'all', city: 'all', slaRisk: false, search: '', sortBy: 'scheduledDate', sortDir: 'asc' };

    expect(classifyTaskMutation(before, { ...before, status: 'completed' }, state)).toBe('refetch');
  });

  test('replaces a complete row only when membership and sort tuple stay stable', () => {
    const before = { id: 7, taskDate: '2026-08-11', scheduledDate: '2026-08-11', status: 'scheduled', technicianId: 2, city: 'Riyadh', exceedSLA: false, customerName: 'Before' };
    const after = { ...before, customerName: 'After', notes: 'updated' };
    const state = { activeDate: '2026-08-11', status: 'scheduled', technician: '2', city: 'Riyadh', slaRisk: false, search: '', sortBy: 'scheduledDate', sortDir: 'asc' };

    expect(classifyTaskMutation(before, after, state)).toBe('replace');
  });

  test('refetches for changed sort tuple or filter membership and marks incomplete results uncertain', () => {
    const before = { id: 7, taskDate: '2026-08-11', status: 'scheduled', technicianId: 2, city: 'Riyadh', exceedSLA: false, customerName: 'Before' };
    const state = { activeDate: '2026-08-11', status: 'scheduled', technician: '2', city: 'Riyadh', slaRisk: false, search: '', sortBy: 'customerName', sortDir: 'asc' };

    expect(classifyTaskMutation(before, { ...before, customerName: 'Changed' }, state)).toBe('refetch');
    expect(classifyTaskMutation(before, { ...before, technicianId: 3 }, state)).toBe('refetch');
    expect(classifyTaskMutation(before, { id: 7, status: 'scheduled' }, state)).toBe('uncertain');
  });

  test('treats textual SLA values by meaning instead of JavaScript truthiness', () => {
    const before = { id: 7, taskDate: '2026-08-11', status: 'scheduled', technicianId: 2, city: 'Riyadh', exceedSLA: 'No' };
    const state = { activeDate: '2026-08-11', status: 'all', technician: 'all', city: 'all', slaRisk: false, search: '', sortBy: 'scheduledDate', sortDir: 'asc' };

    expect(classifyTaskMutation(before, { ...before, exceedSLA: 'Yes' }, state)).toBe('refetch');
  });

  test.each(['customerName', 'createdAt', 'updatedAt'])(
    'marks a mutation uncertain when the active %s sort field is absent',
    (sortBy) => {
      const before = { id: 7, taskDate: '2026-08-11', status: 'scheduled', technicianId: 2, city: 'Riyadh', exceedSLA: false };
      const state = { activeDate: '2026-08-11', status: 'all', technician: 'all', city: 'all', slaRisk: false, search: '', sortBy, sortDir: 'asc' };

      expect(classifyTaskMutation(before, { ...before, notes: 'updated' }, state)).toBe('uncertain');
    }
  );
});

test('carries the owner archive filter into persistence and the cache key',()=>{
 const active={mode:'all',archive:'active'},archived={mode:'all',archive:'only'};
 expect(buildTaskListParams(archived).archive).toBe('only');
 expect(getTaskQueryKey(active)).not.toEqual(getTaskQueryKey(archived));
});
