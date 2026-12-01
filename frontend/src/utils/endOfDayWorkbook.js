import { resolveManagerName } from './managementActions';
import { dayCloseText, findComponent, reasonClassText } from './dayCloseCopy';

const labels = {
  ar: { summary: 'الملخص التنفيذي', managers: 'أداء المديرين', carry: 'الأعمال المرحلة', orders: 'أدلة الطلبات', policy: 'سياسة القياس', metric: 'المؤشر', value: 'القيمة', manager: 'مدير الفريق', score: 'الدرجة', status: 'التصنيف', confidence: 'الثقة', direction: 'الاتجاه', total: 'إجمالي حمل العمل', completed: 'المكتمل', carryTotal: 'إجمالي المرحّل', date: 'تاريخ التشغيل', order: 'الطلب', cohort: 'الفئة', outcome: 'النتيجة', reason: 'السبب', risks: 'المخاطر', actions: 'إجراءات المتابعة', action: 'الإجراء', owner: 'المسؤول', due: 'موعد المتابعة', managementActions: 'إجراءات الإدارة', explanation: 'التفسير', corrective: 'الإجراء التصحيحي', itemStatus: { open: 'مفتوح', done: 'منجز' }, dayClose: 'إغلاق اليوم', closedBy: 'أغلقه', carryPoints: 'نقاط الترحيل', reasonClass: 'فئة السبب', points: 'النقاط', priorBacklog: 'متأخر سابق', lateClosures: 'الإغلاق المتأخر', closedAt: 'وقت الإغلاق (الرياض)', punctuality: 'انضباط إغلاق اليوم', name: 'الاسم', onTime: 'في الوقت', late: 'متأخر', notClosedDays: 'أيام لم تُغلق', otherClosedDays: 'أيام أغلقها غير مديري العمليات (لا تُحتسب)', yes: 'نعم', no: 'لا' },
  en: { summary: 'Executive Summary', managers: 'Manager Performance', carry: 'Carry Forward', orders: 'Order Evidence', policy: 'Scoring Policy', metric: 'Metric', value: 'Value', manager: 'Team manager', score: 'Score', status: 'Status', confidence: 'Confidence', direction: 'Direction', total: 'Total workload', completed: 'Completed', carryTotal: 'Carry-forward total', date: 'Operational date', order: 'Order', cohort: 'Cohort', outcome: 'Outcome', reason: 'Reason', risks: 'Risks', actions: 'Action Items', action: 'Action', owner: 'Owner', due: 'Follow-up date', managementActions: 'Management Actions', explanation: 'Explanation', corrective: 'Corrective action', itemStatus: { open: 'Open', done: 'Done' }, dayClose: 'Day close', closedBy: 'Closed by', carryPoints: 'Carry-Forward Points', reasonClass: 'Reason category', points: 'Points', priorBacklog: 'Prior backlog', lateClosures: 'Late Closures', closedAt: 'Closed at (Riyadh)', punctuality: 'Day-Close Punctuality', name: 'Name', onTime: 'On time', late: 'Late', notClosedDays: 'Days not closed', otherClosedDays: 'Days closed by others (not scored)', yes: 'Yes', no: 'No' },
};

const cell = (value, extra = {}) => ({ value: value ?? '', ...extra });
const header = (values) => values.map((value) => cell(value, { fontWeight: 'bold', backgroundColor: '#E9EFEC' }));
const row = (values) => values.map((value) => value instanceof Date ? cell(value, { type: Date, format: 'yyyy-mm-dd' }) : cell(value));

export function buildEndOfDayWorkbook(report = {}, { lang = 'ar' } = {}) {
  const language = lang === 'en' ? 'en' : 'ar';
  const t = labels[language];
  const managers = report.managerPerformance || [];
  const carry = report.allCarryForward || managers.flatMap((manager) => (manager.carryForward || []).map((item) => ({ ...item, managerName: manager.managerName })));
  const hasDayClose = report.dayClose !== undefined || Boolean(report.dayCloseError);
  const dayCloseRows = hasDayClose ? [row([t.dayClose, dayCloseText(report.dayCloseError ? null : report.dayClose, language, report.operationalDate)]), row([t.closedBy, report.dayClose?.closedBy?.name || ''])] : [];
  const carryPoints = managers.flatMap((manager) => (findComponent(manager, 'carry_forward_discipline')?.evidence || []).map((item) => row([manager.managerName, item.requestNumber || item.id, reasonClassText(item.reasonClass, language), item.priorBacklog ? t.yes : t.no, Number(item.points || 0)])));
  const lateClosures = managers.flatMap((manager) => (findComponent(manager, 'closure_quality')?.lateClosures || []).map((item) => row([manager.managerName, item.requestNumber || item.id, item.completedAtRiyadh || ''])));
  const punctuality = report.closePunctuality;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(report.operationalDate || '') ? new Date(`${report.operationalDate}T12:00:00Z`) : report.operationalDate || '';
  return [
    { sheet: t.summary, columns: [{ width: 28 }, { width: 18 }], stickyRowsCount: 1, data: [header([t.metric, t.value]), row([t.date, date]), row([t.total, Number(report.workload?.total || 0)]), row([t.completed, Number(report.workload?.outcomes?.completed || 0)]), row([t.carryTotal, Number(report.workload?.carryForward || 0)]), ...dayCloseRows] },
    { sheet: t.managers, columns: [{ width: 28 }, { width: 12 }, { width: 24 }, { width: 16 }, { width: 18 }], stickyRowsCount: 1, data: [header([t.manager, t.score, t.status, t.confidence, t.direction]), ...managers.map((manager) => row([manager.managerName, manager.score, manager.label, manager.confidence, manager.direction?.direction || '']))] },
    { sheet: t.carry, columns: [{ width: 26 }, { width: 18 }, { width: 20 }, { width: 18 }, { width: 24 }, { width: 34 }], stickyRowsCount: 1, data: [header([t.manager, t.order, t.cohort, t.outcome, t.reason, t.risks]), ...carry.map((item) => row([item.managerName || '', item.requestNumber || item.id, item.cohort, item.outcome, item.reasonCategory, (item.risks || []).join(' | ')]))] },
    { sheet: t.orders, columns: [{ width: 18 }, { width: 22 }, { width: 18 }, { width: 18 }, { width: 18 }], stickyRowsCount: 1, data: [header([t.order, language === 'ar' ? 'العميل' : 'Customer', language === 'ar' ? 'المدينة' : 'City', language === 'ar' ? 'الحالة' : 'Status', language === 'ar' ? 'الفني' : 'Technician']), ...(report.orders || []).map((order) => row([order.requestNumber || order.id, order.customerName, order.city, order.status, order.technicianName]))] },
    // Today's explanations and corrective actions, as printed in the PDF's management actions section.
    { sheet: t.managementActions, columns: [{ width: 26 }, { width: 34 }, { width: 34 }, { width: 22 }, { width: 16 }], stickyRowsCount: 1, data: [header([t.manager, t.explanation, t.corrective, t.owner, t.due]), ...(report.managementActions || []).map((action) => row([(managers.find((manager) => Number(manager.managerTechnicianId) === Number(action.managerTechnicianId)) || {}).managerName || '-', action.explanation || '', action.correctiveAction || '', action.responsiblePerson || '', action.followUpDate || '']))] },
    { sheet: t.actions, columns: [{ width: 26 }, { width: 34 }, { width: 22 }, { width: 16 }, { width: 12 }], stickyRowsCount: 1, data: [header([t.manager, t.action, t.owner, t.due, t.status]), ...(report.actionItems || []).map((item) => row([resolveManagerName(item, managers, language), item.correctiveAction || '', item.responsiblePerson || '', item.followUpDate || '', t.itemStatus[item.status] || item.status || '']))] },
    { sheet: t.policy, columns: [{ width: 30 }, { width: 15 }], stickyRowsCount: 1, data: [header([t.metric, t.value]), row(['policy_version', Number(report.policy?.version || 0)]), ...Object.entries(report.policy?.weights || {}).map(([key, value]) => row([key, Number(value)]))] },
    // Policy v3 sheets, appended so earlier sheet positions stay stable.
    { sheet: t.carryPoints, columns: [{ width: 26 }, { width: 18 }, { width: 22 }, { width: 14 }, { width: 10 }], stickyRowsCount: 1, data: [header([t.manager, t.order, t.reasonClass, t.priorBacklog, t.points]), ...carryPoints] },
    { sheet: t.lateClosures, columns: [{ width: 26 }, { width: 18 }, { width: 20 }], stickyRowsCount: 1, data: [header([t.manager, t.order, t.closedAt]), ...lateClosures] },
    { sheet: t.punctuality, columns: [{ width: 28 }, { width: 12 }, { width: 12 }, { width: 12 }], stickyRowsCount: 1, data: [header([t.name, t.onTime, t.late, t.score]), ...((punctuality?.closers) || []).map((closer) => row([closer.name, Number(closer.onTime || 0), Number(closer.late || 0), Number(closer.score || 0)])), ...(punctuality ? [row([t.notClosedDays, Number(punctuality.notClosedDays || 0), '', '']), row([t.otherClosedDays, Number(punctuality.otherClosedDays || 0), '', ''])] : [])] },
  ];
}

function excelColumn(index) {
  let value = index;
  let result = '';
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result || 'A';
}

export async function addEndOfDayWorkbookFilters(bytes, workbook) {
  const { unzipSync, zipSync, strFromU8, strToU8 } = await import('fflate');
  const files = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  workbook.forEach((sheet, index) => {
    const path = `xl/worksheets/sheet${index + 1}.xml`;
    if (!files[path] || !sheet.data?.length) return;
    const columnCount = Math.max(1, ...sheet.data.map((dataRow) => dataRow.length));
    const reference = `A1:${excelColumn(columnCount)}${sheet.data.length}`;
    const xml = strFromU8(files[path]);
    files[path] = strToU8(xml.replace('</sheetData>', `</sheetData><autoFilter ref="${reference}"/>`));
  });
  return zipSync(files);
}

export async function exportEndOfDayWorkbook(report, { lang = 'ar', filename = '' } = {}) {
  const module = await import('write-excel-file/browser');
  const writeExcelFile = module.default || module;
  const workbook = buildEndOfDayWorkbook(report, { lang });
  const blob = await writeExcelFile(workbook).toBlob();
  const filtered = await addEndOfDayWorkbookFilters(await blob.arrayBuffer(), workbook);
  const url = URL.createObjectURL(new Blob([filtered], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || `end-of-day-${report.operationalDate || 'report'}-${lang}.xlsx`;
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => { URL.revokeObjectURL(url); link.remove(); }, 0);
}
