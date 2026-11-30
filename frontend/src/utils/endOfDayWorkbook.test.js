import { addEndOfDayWorkbookFilters, buildEndOfDayWorkbook } from './endOfDayWorkbook';
import { mkdirSync, writeFileSync } from 'node:fs';

const report = { operationalDate: '2026-10-12', workload: { total: 8, carryForward: 5, outcomes: { completed: 3 } }, managerPerformance: [{ managerKey: '10', managerName: 'Manager Alpha', score: 72.5, label: 'watch', confidence: 'medium', direction: { direction: 'stable' }, carryForward: [{ id: 'ORD-7', requestNumber: 'REQ-7', cohort: 'prior_backlog', outcome: 'open', reasonCategory: 'operational_reason', risks: ['sla_exceeded'] }] }], orders: [{ id: 'ORD-7', requestNumber: 'REQ-7', customerName: 'Customer', city: 'Dammam', status: 'pending', technicianName: 'Ali' }], policy: { version: 1, weights: { daily_commitment_execution: 35, backlog_recovery: 25 } } };

test.each([['ar', ['الملخص التنفيذي', 'أداء المديرين', 'الأعمال المرحلة', 'أدلة الطلبات', 'إجراءات المتابعة', 'سياسة القياس']], ['en', ['Executive Summary', 'Manager Performance', 'Carry Forward', 'Order Evidence', 'Action Items', 'Scoring Policy']]])('builds reconciled %s multi-sheet workbook data', (lang, names) => {
  const workbook = buildEndOfDayWorkbook(report, { lang });
  expect(workbook.map((sheet) => sheet.sheet)).toEqual(names);
  expect(workbook[0].data[2][1].value).toBe(8);
  expect(workbook[0].data[2][1].type).toBeUndefined();
  expect(workbook[0].data[1][1].value).toBeInstanceOf(Date);
  expect(workbook[1].data[1][1].value).toBe(72.5);
  expect(workbook[2].data[1][1].value).toBe('REQ-7');
  expect(workbook[3].data[1][0].value).toBe('REQ-7');
  expect(workbook.every((sheet) => sheet.stickyRowsCount === 1)).toBe(true);
});

test('adds an autofilter covering every populated sheet row', async () => {
  const { zipSync, unzipSync, strToU8, strFromU8 } = await import('fflate');
  const source = zipSync({ 'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData></sheetData></worksheet>') });
  const result = await addEndOfDayWorkbookFilters(source, [{ data: [[1, 2], [3, 4]] }]);
  expect(strFromU8(unzipSync(result)['xl/worksheets/sheet1.xml'])).toContain('<autoFilter ref="A1:B2"/>');
});

if (process.env.GENERATE_END_OF_DAY_WORKBOOK_FIXTURE === 'true') {
  test('writes a representative workbook artifact', async () => {
    mkdirSync('../output/excel', { recursive: true });
    const module = await import('write-excel-file/node');
    const writeExcelFile = module.default || module;
    const workbook = buildEndOfDayWorkbook(report, { lang: 'en' });
    const buffer = await writeExcelFile(workbook).toBuffer();
    writeFileSync('../output/excel/end-of-day-performance.xlsx', await addEndOfDayWorkbookFilters(buffer, workbook));
  });
}

test('the workbook has an Action Items sheet in both languages', () => {
  const data = { actionItems: [{ id: 1, correctiveAction: 'X', status: 'open' }] };
  const en = buildEndOfDayWorkbook(data, { lang: 'en' }).find((sheet) => sheet.sheet === 'Action Items');
  expect(en.data[1].map((c) => c.value)).toEqual(['X', '', '', 'open']);
  expect(buildEndOfDayWorkbook(data, { lang: 'ar' }).some((sheet) => sheet.sheet === 'إجراءات المتابعة')).toBe(true);
});

test('user-typed text stays a plain string cell (no formula type)', () => {
  const sheet = buildEndOfDayWorkbook({ actionItems: [{ correctiveAction: '=1+1', responsiblePerson: '@SUM(A1)' }] }, { lang: 'en' }).find((s) => s.sheet === 'Action Items');
  expect(sheet.data[1][0]).toEqual({ value: '=1+1' });
  expect(sheet.data[1][0].type).toBeUndefined();
});
