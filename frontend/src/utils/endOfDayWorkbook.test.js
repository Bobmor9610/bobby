import { addEndOfDayWorkbookFilters, buildEndOfDayWorkbook } from './endOfDayWorkbook';
import { mkdirSync, writeFileSync } from 'node:fs';

const report = { operationalDate: '2026-10-12', workload: { total: 8, carryForward: 5, outcomes: { completed: 3 } }, managerPerformance: [{ managerKey: '10', managerName: 'Manager Alpha', score: 72.5, label: 'watch', confidence: 'medium', direction: { direction: 'stable' }, carryForward: [{ id: 'ORD-7', requestNumber: 'REQ-7', cohort: 'prior_backlog', outcome: 'open', reasonCategory: 'operational_reason', risks: ['sla_exceeded'] }] }], orders: [{ id: 'ORD-7', requestNumber: 'REQ-7', customerName: 'Customer', city: 'Dammam', status: 'pending', technicianName: 'Ali' }], policy: { version: 1, weights: { daily_commitment_execution: 35, backlog_recovery: 25 } } };

test.each([['ar', ['الملخص التنفيذي', 'أداء المديرين', 'الأعمال المرحلة', 'أدلة الطلبات', 'إجراءات الإدارة', 'إجراءات المتابعة', 'سياسة القياس', 'نقاط الترحيل', 'الإغلاق المتأخر', 'انضباط إغلاق اليوم']], ['en', ['Executive Summary', 'Manager Performance', 'Carry Forward', 'Order Evidence', 'Management Actions', 'Action Items', 'Scoring Policy', 'Carry-Forward Points', 'Late Closures', 'Day-Close Punctuality']]])('builds reconciled %s multi-sheet workbook data', (lang, names) => {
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
  expect(en.data[0].map((c) => c.value)).toEqual(['Team manager', 'Action', 'Owner', 'Follow-up date', 'Status']);
  expect(en.data[1].map((c) => c.value)).toEqual(['Unowned', 'X', '', '', 'Open']);
  expect(buildEndOfDayWorkbook(data, { lang: 'ar' }).some((sheet) => sheet.sheet === 'إجراءات المتابعة')).toBe(true);
});

test('user-typed text stays a plain string cell (no formula type)', () => {
  const sheet = buildEndOfDayWorkbook({ actionItems: [{ correctiveAction: '=1+1', responsiblePerson: '@SUM(A1)' }] }, { lang: 'en' }).find((s) => s.sheet === 'Action Items');
  expect(sheet.data[1][1]).toEqual({ value: '=1+1' });
  expect(sheet.data[1][1].type).toBeUndefined();
});

test('action item status is localized and the manager is named', () => {
  const data = {
    managerPerformance: [{ managerKey: '10', managerTechnicianId: 10, managerName: 'Manager Alpha' }],
    actionItems: [{ id: 1, managerKey: '10', correctiveAction: 'A', status: 'open' }, { id: 2, managerKey: '99', correctiveAction: 'B', status: 'done' }],
  };
  const ar = buildEndOfDayWorkbook(data, { lang: 'ar' }).find((sheet) => sheet.sheet === 'إجراءات المتابعة');
  expect(ar.data[1].map((c) => c.value)).toEqual(['Manager Alpha', 'A', '', '', 'مفتوح']);
  expect(ar.data[2].map((c) => c.value)).toEqual(['المدير #99', 'B', '', '', 'منجز']);
  const en = buildEndOfDayWorkbook(data, { lang: 'en' }).find((sheet) => sheet.sheet === 'Action Items');
  expect(en.data[2][4].value).toBe('Done');
});

test("the workbook carries today's explanations and corrective actions like the PDF", () => {
  const data = {
    managerPerformance: [{ managerKey: '10', managerTechnicianId: 10, managerName: 'Manager Alpha' }],
    managementActions: [
      { managerTechnicianId: 10, explanation: 'Late parts', correctiveAction: 'Reorder', responsiblePerson: 'Ali', followUpDate: '2026-11-30' },
      { managerTechnicianId: 99, explanation: 'Orphan' },
    ],
  };
  const en = buildEndOfDayWorkbook(data, { lang: 'en' }).find((sheet) => sheet.sheet === 'Management Actions');
  expect(en.data[0].map((c) => c.value)).toEqual(['Team manager', 'Explanation', 'Corrective action', 'Owner', 'Follow-up date']);
  expect(en.data[1].map((c) => c.value)).toEqual(['Manager Alpha', 'Late parts', 'Reorder', 'Ali', '2026-11-30']);
  expect(en.data[2].map((c) => c.value)).toEqual(['-', 'Orphan', '', '', '']);
  expect(buildEndOfDayWorkbook(data, { lang: 'ar' }).some((sheet) => sheet.sheet === 'إجراءات الإدارة')).toBe(true);
});

test('the workbook carries day close, carry-forward points, late closures and punctuality (policy v3)', () => {
  const v3 = {
    operationalDate: '2026-11-29',
    workload: { total: 8, carryForward: 4, outcomes: { completed: 4 } },
    dayClose: { status: 'on_time', closedAtRiyadh: { date: '2026-11-29', time: '21:10' }, closedBy: { id: 5, name: 'Sara' } },
    closePunctuality: { notClosedDays: 1, closers: [{ userId: 5, name: 'Sara', onTime: 2, late: 1, score: 66.7 }, { userId: 6, name: 'Omar', onTime: 1, late: 1, score: 50 }] },
    dayCloseError: false,
    managerPerformance: [{ managerKey: '20', managerName: 'Manager V3', components: [
      { key: 'carry_forward_discipline', evidence: [{ id: 'b2', requestNumber: 'REQ-B2', reasonClass: 'awaiting_reason', priorBacklog: true, points: 1.5 }] },
      { key: 'closure_quality', lateClosures: [{ id: 't2', requestNumber: 'REQ-2', completedAtRiyadh: '22:30' }] },
    ] }],
  };
  const workbook = buildEndOfDayWorkbook(v3, { lang: 'en' });
  const values = (name) => workbook.find((sheet) => sheet.sheet === name).data.map((cells) => cells.map((c) => c.value));
  expect(values('Executive Summary').slice(-2)).toEqual([['Day close', 'Closed on time'], ['Closed by', 'Sara']]);
  expect(values('Carry-Forward Points')[1]).toEqual(['Manager V3', 'REQ-B2', 'No reason', 'Yes', 1.5]);
  expect(values('Late Closures')[1]).toEqual(['Manager V3', 'REQ-2', '22:30']);
  expect(values('Day-Close Punctuality').slice(1)).toEqual([['Sara', 2, 1, 66.7], ['Omar', 1, 1, 50], ['Days not closed', 1, '', ''], ['Days closed by others (not scored)', 0, '', '']]);
  const ar = buildEndOfDayWorkbook(v3, { lang: 'ar' });
  expect(ar[0].data.slice(-2).map((cells) => cells.map((c) => c.value))).toEqual([['إغلاق اليوم', 'أُغلق في الوقت'], ['أغلقه', 'Sara']]);
});

test('an admin-closed day keeps the day-close row and is counted apart from operations managers', () => {
  const report = {
    dayClose: { status: 'late', closedAtRiyadh: { date: '2026-11-29', time: '22:45' }, closedBy: { id: 1, name: 'Admin', role: 'admin' } },
    closePunctuality: { notClosedDays: 1, otherClosedDays: 3, closers: [{ userId: 5, name: 'Sara', onTime: 1, late: 0, score: 100 }, { userId: 6, name: 'Omar', onTime: 1, late: 1, score: 50 }] },
    dayCloseError: false, operationalDate: '2026-11-29',
  };
  const workbook = buildEndOfDayWorkbook(report, { lang: 'en' });
  const values = (name) => workbook.find((sheet) => sheet.sheet === name).data.map((cells) => cells.map((c) => c.value));
  expect(values('Executive Summary').slice(-2)).toEqual([['Day close', 'Closed late 22:45'], ['Closed by', 'Admin']]);
  expect(values('Day-Close Punctuality').slice(1).map((r) => r[0])).toEqual(['Sara', 'Omar', 'Days not closed', 'Days closed by others (not scored)']);
  expect(values('Day-Close Punctuality').at(-1)[1]).toBe(3);
});
