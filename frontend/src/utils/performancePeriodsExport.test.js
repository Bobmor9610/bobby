import { buildPerformancePeriodsPrintHtml, buildPerformancePeriodsWorkbook } from './performancePeriodsExport';
import { closedDaysCaption, daysPhrase, hasTeamScore, heatCell, heatTone, readPeriodQuery, shiftPeriod, snapToPeriodStart } from './performancePeriods';

const report = {
  period: 'week', start: '2026-11-29', end: '2026-12-05', policyVersion: 3,
  days: [{ date: '2026-11-29', status: 'closed' }, { date: '2026-11-30', status: 'not_closed' }],
  team: { score: 78.4, sufficient: true, orders: 12, completionRate: 91.7, closedDays: 1, totalDays: 7, delta: -1.2, deltaDirection: 'down' },
  managers: [
    { managerKey: '10', managerName: '<b>Ali</b>', score: 84.6, sufficient: true, rank: 1, delta: 15.4, deltaDirection: 'up', orders: 10, completionRate: 90, carried: { customer: 1, operational: 2, noReason: 3, total: 6 }, lateClosures: 1, awaitingReason: 3, emergency: { rate: 50 }, scoredDays: 3, bestDay: { date: '2026-11-29', score: 90 }, worstDay: { date: '2026-11-29', score: 90 },
      components: [{ key: 'daily_commitment_execution', score: 80, numerator: 8, denominator: 10, appliedWeight: 46.15 }],
      daily: [{ date: '2026-11-29', status: 'closed', policyVersion: 3, score: 90 }, { date: '2026-11-30', status: 'not_closed', policyVersion: null, score: null }] },
    { managerKey: '20', managerName: 'Badr', score: 40, sufficient: false, rank: null, orders: 2, carried: { total: 0 }, components: [], daily: [] },
  ],
  dayClose: { closers: [{ name: 'Sara', onTime: 2, late: 1, score: 66.7 }], notClosedDays: 1, otherClosedDays: 1, teamScore: 50, days: [{ date: '2026-11-29', status: 'late', closedAtRiyadh: { date: '2026-11-29', time: '22:15' }, closedBy: { name: 'Sara' } }] },
  otherPolicyDays: [{ date: '2026-11-28', policyVersion: 2 }],
};

test('period helpers snap, shift and colour by the approved thresholds', () => {
  expect(snapToPeriodStart('week', '2026-12-05')).toBe('2026-11-29');
  expect(snapToPeriodStart('month', '2026-12-05')).toBe('2026-12-01');
  expect(shiftPeriod('month', '2026-01-01', -1)).toBe('2025-12-01');
  expect(shiftPeriod('week', '2026-11-29', 1)).toBe('2026-12-06');
  expect(readPeriodQuery('?period=bad&start=nope', '2026-12-03')).toEqual({ period: 'week', start: '2026-11-29' });
  expect([80, 79.99, 60, 59.99, null].map(heatTone)).toEqual(['good', 'watch', 'watch', 'risk', 'none']);
});

test('the printable report escapes names and carries the period fields', () => {
  const html = buildPerformancePeriodsPrintHtml(report, { lang: 'en' });
  expect(html).toContain('&lt;b&gt;Ali&lt;/b&gt;');
  expect(html).not.toContain('<b>Ali</b>');
  expect(html).toContain('Insufficient data');
  expect(html).toContain('↑ +15.4 Improved');
  expect(html).toContain('↓ -1.2 Declined');
  expect(html).toContain('heat--good');
  expect(html).toContain('Not closed');
  expect(html).toContain('Closed late 22:15');
  expect(html).toContain('2026-11-28 (v2)');
  expect(buildPerformancePeriodsPrintHtml(report, { lang: 'ar' })).toContain('dir="rtl"');
});

test('the workbook has the summary, ranking, components, calendar, reasons and punctuality sheets', () => {
  const workbook = buildPerformancePeriodsWorkbook(report, { lang: 'en' });
  expect(workbook.map((sheet) => sheet.sheet)).toEqual(['Team summary', 'Team manager ranking', 'Measurement components', 'Performance calendar', 'Carry-forward reasons', 'Day-close punctuality']);
  const ranking = workbook[1].data;
  expect(ranking[1].slice(0, 4).map((cell) => cell.value)).toEqual([1, '<b>Ali</b>', 84.6, '↑ +15.4 Improved']);
  expect(ranking[2][2].value).toBe('Insufficient data');
  expect(workbook[3].data[1].map((cell) => cell.value)).toEqual(['<b>Ali</b>', 90, 'Not closed']);
  expect(workbook[4].data[1].map((cell) => cell.value)).toEqual(['<b>Ali</b>', 1, 2, 3, 6]);
  expect(workbook[5].data[1].map((cell) => cell.value)).toEqual(['Sara', 2, 1, 66.7]);
});

test('day phrases agree in number in Arabic and English', () => {
  expect([1, 2, 3, 10, 11, 31].map((n) => daysPhrase(n, 'ar'))).toEqual(['يوم واحد', 'يومان', '3 أيام', '10 أيام', '11 يوماً', '31 يوماً']);
  expect([1, 2, 11].map((n) => daysPhrase(n, 'en'))).toEqual(['1 day', '2 days', '11 days']);
  expect(closedDaysCaption(1, 'en')).toBe('based on 1 closed day');
  expect(closedDaysCaption(3, 'ar')).toBe('مبني على 3 يوم مغلق');
});

test('gap cells carry visible text and the team score needs one scored day', () => {
  expect(heatCell({ date: '2026-12-01', status: 'not_closed', score: null }, { lang: 'ar' }).shown).toBe('لم يُغلق');
  expect(heatCell({ date: '2026-12-05', status: 'pending', score: null }, { lang: 'ar' }).shown).toBe('لم يُغلق بعد');
  expect(heatCell({ date: '2026-12-02', status: 'closed', policyVersion: 3, score: 88 }, { lang: 'ar', policyVersion: 3 }).shown).toBe('88');
  expect(hasTeamScore({ score: 61.5, scoredDays: 1, sufficient: false })).toBe(true);
  expect(hasTeamScore({ score: null, scoredDays: 0 })).toBe(false);
  const html = buildPerformancePeriodsPrintHtml({ ...report, team: { ...report.team, sufficient: false, scoredDays: 1 } }, { lang: 'en' });
  expect(html).toContain('<td>78.4</td>');
});
