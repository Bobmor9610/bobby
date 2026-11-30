import { buildEndOfDayPrintHtml } from './endOfDayPrintReport';
import { mkdirSync, writeFileSync } from 'node:fs';

const report = { operationalDate: '2026-10-12', reportFingerprint: 'abc', workload: { total: 8, carryForward: 5, outcomes: { completed: 3 } }, managerPerformance: [{ managerKey: '10', managerName: 'Manager Alpha', score: 72.5, label: 'watch', confidence: 'medium', direction: { direction: 'improving' }, components: [{ key: 'backlog_recovery', score: 50, numerator: 1, denominator: 2, appliedWeight: 31.25 }], carryForward: [{ id: 'ORD-7', requestNumber: 'REQ-7', cohort: 'prior_backlog', outcome: 'open', reasonCategory: 'operational_reason', risks: ['sla_exceeded'] }] }], policy: { version: 1, weights: { backlog_recovery: 25 } } };

test.each([['ar', 'rtl', 'تقرير أداء نهاية اليوم'], ['en', 'ltr', 'End-of-Day Performance Report']])('builds semantic %s print HTML with identical facts', (lang, dir, heading) => {
  const html = buildEndOfDayPrintHtml(report, { lang });
  expect(html).toContain(`<html lang="${lang}" dir="${dir}">`);
  expect(html).toContain(heading);
  expect(html).toContain('Manager Alpha');
  expect(html).toContain('72.5');
  expect(html).toContain('REQ-7');
  expect(html).not.toContain('<canvas');
  expect(html).not.toContain('<img');
});

if (process.env.GENERATE_END_OF_DAY_PRINT_FIXTURES === 'true') {
  const directory = '../tmp/pdfs';
  mkdirSync(directory, { recursive: true });
  const carryForward = Array.from({ length: 42 }, (_, index) => ({ id: `ORD-${index + 1}`, requestNumber: `REQ-${index + 1}`, cohort: index % 3 === 0 ? 'same_day_emergency' : 'prior_backlog', outcome: 'open', reasonCategory: index % 2 ? 'operational_reason' : 'customer_deferred', risks: index % 4 ? ['sla_exceeded'] : ['overdue_return'] }));
  const printReport = { ...report, workload: { total: 45, carryForward: 42, outcomes: { completed: 3 } }, managerPerformance: [{ ...report.managerPerformance[0], carryForward }] };
  for (const lang of ['ar', 'en']) writeFileSync(`${directory}/end-of-day-${lang}.html`, buildEndOfDayPrintHtml(printReport, { lang }));
}

test('the printed report includes management actions and open follow-ups', () => {
  const html = buildEndOfDayPrintHtml({ managementActions: [{ managerTechnicianId: 10, explanation: 'Late parts', correctiveAction: 'Reorder <b>', responsiblePerson: 'Ali', followUpDate: '2026-11-30' }],
    actionItems: [{ id: 1, status: 'open', correctiveAction: 'Call customer', followUpDate: '2026-11-29' }, { id: 2, status: 'done', correctiveAction: 'Hidden done' }], managerPerformance: [{ managerKey: '10', managerTechnicianId: 10, managerName: 'M' }] }, { lang: 'en' });
  expect(html).toContain('Management actions');
  expect(html).toContain('Reorder &lt;b&gt;');
  expect(html).toContain('Call customer');
  expect(html).not.toContain('Hidden done');
  expect(buildEndOfDayPrintHtml({ managementActions: [{ explanation: 'x' }] }, { lang: 'ar' })).toContain('إجراءات الإدارة');
});

test('open follow-ups carry a manager column, including managers absent from the day', () => {
  const html = buildEndOfDayPrintHtml({
    actionItems: [
      { id: 1, status: 'open', managerKey: '10', correctiveAction: 'Present manager action' },
      { id: 2, status: 'open', managerKey: '99', correctiveAction: 'Absent manager action' },
      { id: 3, status: 'open', managerKey: '77', managerName: 'Named Absent', correctiveAction: 'Named action' },
    ],
    managerPerformance: [{ managerKey: '10', managerTechnicianId: 10, managerName: 'M Present' }],
  }, { lang: 'en' });
  expect(html).toContain('<th>Team manager</th><th>Corrective action</th>');
  expect(html).toContain('<td>M Present</td><td>Present manager action</td>');
  expect(html).toContain('<td>Manager #99</td><td>Absent manager action</td>');
  expect(html).toContain('<td>Named Absent</td><td>Named action</td>');
  expect(buildEndOfDayPrintHtml({ actionItems: [{ id: 4, status: 'open', managerKey: '5', correctiveAction: 'x' }] }, { lang: 'ar' })).toContain('<td>المدير #5</td>');
});

test('management actions without a matching manager print a dash', () => {
  const html = buildEndOfDayPrintHtml({ managementActions: [{ managerTechnicianId: 99, explanation: 'Orphan' }] }, { lang: 'en' });
  expect(html).toContain('<td>-</td><td>Orphan</td>');
});
