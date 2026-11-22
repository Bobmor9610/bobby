import { buildTechnicianOrderParams, createTechnicianOrderQuery, parseTechnicianOrderUrlQuery, queryForTechnicianSection, submitTechnicianOrderQuery } from './technicianOrderQuery';

describe('technician order query', () => {
  test('normalizes every request to pageSize 50 and resets page only on submit', () => {
    const draft = createTechnicianOrderQuery({ page: 4, search: ' 050 ', pageSize: 200, operationalDate: '2026-08-20' });
    expect(buildTechnicianOrderParams(draft)).toEqual(expect.objectContaining({ page: 4, pageSize: 50, search: '050' }));
    expect(submitTechnicianOrderQuery(draft, { district: 'Olaya' })).toEqual(expect.objectContaining({ page: 1, pageSize: 50, district: 'Olaya' }));
  });

  test('maps route queues and seven-day scope to server filters', () => {
    expect(buildTechnicianOrderParams(queryForTechnicianSection('week', '2026-08-20'))).toEqual(expect.objectContaining({ dateFrom: '2026-08-20', dateTo: '2026-08-26' }));
    expect(buildTechnicianOrderParams(queryForTechnicianSection('follow-up', '2026-08-20')).workQueue).toBe('follow-up');
    expect(buildTechnicianOrderParams(queryForTechnicianSection('closure', '2026-08-20'))).toEqual(expect.objectContaining({ workQueue: 'closure', operationalDate: '2026-08-20' }));
    expect(buildTechnicianOrderParams(queryForTechnicianSection('completed', '2026-08-20'))).toEqual(expect.objectContaining({ workQueue: 'completed', status: 'completed' }));
    expect(buildTechnicianOrderParams(queryForTechnicianSection('returns', '2026-08-20'))).toEqual(expect.objectContaining({ workQueue: 'returns' }));
    expect(buildTechnicianOrderParams(queryForTechnicianSection('returns', '2026-08-20')).status).toBeUndefined();
  });
});

describe('parseTechnicianOrderUrlQuery', () => {
  test('accepts only supported scope and numeric technician id values', () => {
    expect(parseTechnicianOrderUrlQuery('?scope=week&technicianId=42')).toEqual({ scope: 'week', technicianId: '42' });
    expect(parseTechnicianOrderUrlQuery('?scope=forever&technicianId=abc')).toEqual({ scope: '', technicianId: '' });
  });

  test('reads a chosen day from the URL and falls back to today when the date is invalid', () => {
    expect(parseTechnicianOrderUrlQuery('?scope=custom&date=2026-11-09')).toEqual({ scope: 'custom', technicianId: '', customDate: '2026-11-09' });
    expect(buildTechnicianOrderParams(createTechnicianOrderQuery({ operationalDate: '2026-11-03', ...parseTechnicianOrderUrlQuery('?scope=custom&date=2026-11-09') })))
      .toEqual(expect.objectContaining({ dateFrom: '2026-11-09', dateTo: '2026-11-09' }));
    expect(parseTechnicianOrderUrlQuery('?scope=custom&date=tomorrow')).toEqual({ scope: 'today', technicianId: '' });
    expect(parseTechnicianOrderUrlQuery('?scope=today&date=2026-11-09')).toEqual({ scope: 'today', technicianId: '' });
  });
});

test('export metadata describes the effective submitted date range', () => {
  const { getTechnicianExportFileDate } = require('./technicianOrderQuery');
  expect(getTechnicianExportFileDate({ scope: 'week', operationalDate: '2026-11-14' }, '2026-11-14')).toBe('2026-11-14-to-2026-11-20');
  expect(getTechnicianExportFileDate({ scope: 'custom', customDate: '2026-11-12' }, '2026-11-14')).toBe('2026-11-12');
  expect(getTechnicianExportFileDate({ dateFrom: '2026-11-09', dateTo: '2026-11-15' }, '2026-11-14')).toBe('2026-11-09-to-2026-11-15');
});
