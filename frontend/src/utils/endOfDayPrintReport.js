import { resolveManagerName } from './managementActions';
import { componentName, dayCloseText, findComponent, reasonClassText } from './dayCloseCopy';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character]));

const copies = {
  ar: { title: 'تقرير أداء نهاية اليوم', executive: 'الملخص التنفيذي', date: 'تاريخ التشغيل', total: 'إجمالي حمل العمل', completed: 'المكتمل', carry: 'المرحّل', managers: 'أداء مديري الفرق الفنية', manager: 'مدير الفريق', score: 'الدرجة', confidence: 'الثقة', direction: 'الاتجاه', status: 'التصنيف', components: 'مكونات القياس', evidence: 'الأعمال المرحلة', order: 'الطلب', cohort: 'الفئة', outcome: 'النتيجة', reason: 'السبب والمخاطر', policy: 'سياسة القياس', dayClose: 'إغلاق اليوم', punctuality: 'انضباط إغلاق اليوم (آخر ٧ أيام)', name: 'الاسم', onTime: 'في الوقت', late: 'متأخر', notClosedDays: 'أيام لم تُغلق (تُحسب متأخرة على الفريق)', otherClosedDays: 'أيام أغلقها غير مديري العمليات (لا تُحتسب لأحد)', carryPoints: 'انضباط الترحيل', reasonClass: 'فئة السبب', points: 'النقاط', lateClosures: 'إغلاق بعد 22:00', closedAt: 'وقت الإغلاق (الرياض)', actions: 'إجراءات الإدارة', followUps: 'إجراءات سابقة مفتوحة', explanation: 'التفسير', corrective: 'الإجراء التصحيحي', owner: 'المسؤول', due: 'موعد المتابعة', page: 'صفحة' },
  en: { title: 'End-of-Day Performance Report', executive: 'Executive summary', date: 'Operational date', total: 'Total workload', completed: 'Completed', carry: 'Carry-forward', managers: 'Technical Team Manager Performance', manager: 'Team manager', score: 'Score', confidence: 'Confidence', direction: 'Direction', status: 'Status', components: 'Measurement components', evidence: 'Carry-forward evidence', order: 'Order', cohort: 'Cohort', outcome: 'Outcome', reason: 'Reason and risks', policy: 'Scoring policy', dayClose: 'Day close', punctuality: 'Day-close punctuality (last 7 days)', name: 'Name', onTime: 'On time', late: 'Late', notClosedDays: 'Days not closed (counted late for the team)', otherClosedDays: 'Days closed by others than operations managers (not scored)', carryPoints: 'Carry-forward discipline', reasonClass: 'Reason category', points: 'Points', lateClosures: 'Closed after 22:00', closedAt: 'Closed at (Riyadh)', actions: 'Management actions', followUps: 'Open follow-up actions', explanation: 'Explanation', corrective: 'Corrective action', owner: 'Owner', due: 'Follow-up date', page: 'Page' },
};

function rows(items, render, columns) {
  if (!items.length) return `<tr><td colspan="${columns}">-</td></tr>`;
  return items.map(render).join('');
}

export function buildEndOfDayPrintHtml(report = {}, { lang = 'ar', title = '' } = {}) {
  const language = lang === 'en' ? 'en' : 'ar';
  const t = copies[language];
  const rtl = language === 'ar';
  const workload = report.workload || {};
  const outcomes = workload.outcomes || {};
  const managers = report.managerPerformance || [];
  const hasDayClose = report.dayClose !== undefined || Boolean(report.dayCloseError);
  const punctuality = report.closePunctuality;
  const dayCloseHtml = hasDayClose
    ? `<p class="day-close"><strong>${escapeHtml(t.dayClose)}:</strong> ${escapeHtml(dayCloseText(report.dayCloseError ? null : report.dayClose, language, report.operationalDate))}${report.dayClose?.closedBy?.name ? ` - ${escapeHtml(report.dayClose.closedBy.name)}` : ''}</p>${punctuality ? `<h3>${escapeHtml(t.punctuality)}</h3><table><thead><tr><th>${escapeHtml(t.name)}</th><th>${escapeHtml(t.onTime)}</th><th>${escapeHtml(t.late)}</th><th>${escapeHtml(t.score)}</th></tr></thead><tbody>${rows(punctuality.closers || [], (closer) => `<tr><td>${escapeHtml(closer.name)}</td><td>${Number(closer.onTime || 0)}</td><td>${Number(closer.late || 0)}</td><td>${Number(closer.score || 0)}</td></tr>`, 4)}</tbody></table><p>${escapeHtml(t.notClosedDays)}: ${Number(punctuality.notClosedDays || 0)}</p>${Number(punctuality.otherClosedDays || 0) ? `<p>${escapeHtml(t.otherClosedDays)}: ${Number(punctuality.otherClosedDays)}</p>` : ''}` : ''}`
    : '';
  const managerEvidenceHtml = (manager) => {
    const carry = findComponent(manager, 'carry_forward_discipline')?.evidence || [];
    const late = findComponent(manager, 'closure_quality')?.lateClosures || [];
    return `${carry.length ? `<h4>${escapeHtml(t.carryPoints)}</h4><table><thead><tr><th>${escapeHtml(t.order)}</th><th>${escapeHtml(t.reasonClass)}</th><th>${escapeHtml(t.cohort)}</th><th>${escapeHtml(t.points)}</th></tr></thead><tbody>${carry.map((item) => `<tr><td>${escapeHtml(item.requestNumber || item.id)}</td><td>${escapeHtml(reasonClassText(item.reasonClass, language))}</td><td>${escapeHtml(item.cohort)}</td><td>${Number(item.points || 0)}</td></tr>`).join('')}</tbody></table>` : ''}${late.length ? `<h4>${escapeHtml(t.lateClosures)}</h4><table><thead><tr><th>${escapeHtml(t.order)}</th><th>${escapeHtml(t.closedAt)}</th></tr></thead><tbody>${late.map((item) => `<tr><td>${escapeHtml(item.requestNumber || item.id)}</td><td>${escapeHtml(item.completedAtRiyadh)}</td></tr>`).join('')}</tbody></table>` : ''}`;
  };
  const carryForward = report.allCarryForward || managers.flatMap((manager) => (manager.carryForward || []).map((item) => ({ ...item, managerName: manager.managerName })));
  return `<!doctype html><html lang="${language}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escapeHtml(title || t.title)}</title><style>
  @page{size:A4;margin:15mm 12mm 17mm}*{box-sizing:border-box}body{font-family:"Noto Sans Arabic","DejaVu Sans",Arial,sans-serif;color:#173c35;margin:0;font-size:10.5pt;line-height:1.5}header{border-bottom:3px solid #19735f;padding-bottom:8px;margin-bottom:14px}h1{font-size:21pt;margin:0}h2{font-size:15pt;margin:18px 0 8px;color:#14584d}.meta{color:#526b66}.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.kpi{border:1px solid #cbded9;border-radius:8px;padding:9px}.kpi strong{display:block;font-size:18pt}table{width:100%;border-collapse:collapse;margin:7px 0 14px;table-layout:fixed}th,td{border:1px solid #cbd6d3;padding:5px;vertical-align:top;overflow-wrap:anywhere}th{background:#e8f4f1;color:#123e37}tr{break-inside:avoid}.manager{break-inside:avoid}.manager h3{margin:10px 0 4px}.policy{font-size:9pt;background:#f4f7f6;padding:8px;border-radius:7px}.policy-code{direction:ltr;unicode-bidi:embed;display:inline-block}footer{margin-top:10px;text-align:center;color:#667b76;font-size:8pt}</style></head><body>
  <header><h1>${escapeHtml(title || t.title)}</h1><div class="meta">${escapeHtml(t.date)}: ${escapeHtml(report.operationalDate || '')} | ${escapeHtml(report.reportFingerprint || '')}</div></header>
  <main><h2>${escapeHtml(t.executive)}</h2><div class="kpis"><div class="kpi"><span>${escapeHtml(t.total)}</span><strong>${Number(workload.total || 0)}</strong></div><div class="kpi"><span>${escapeHtml(t.completed)}</span><strong>${Number(outcomes.completed || 0)}</strong></div><div class="kpi"><span>${escapeHtml(t.carry)}</span><strong>${Number(workload.carryForward || 0)}</strong></div></div>${dayCloseHtml}
  <h2>${escapeHtml(t.managers)}</h2><table><thead><tr><th>${escapeHtml(t.manager)}</th><th>${escapeHtml(t.score)}</th><th>${escapeHtml(t.status)}</th><th>${escapeHtml(t.direction)}</th><th>${escapeHtml(t.confidence)}</th></tr></thead><tbody>${rows(managers, (manager) => `<tr><td>${escapeHtml(manager.managerName)}</td><td>${manager.score ?? '-'}</td><td>${escapeHtml(manager.label)}</td><td>${escapeHtml(manager.direction?.direction || '')}</td><td>${escapeHtml(manager.confidence)}</td></tr>`, 5)}</tbody></table>
  ${managers.map((manager) => `<section class="manager"><h3>${escapeHtml(manager.managerName)} - ${escapeHtml(t.components)}</h3><table><thead><tr><th>${escapeHtml(t.components)}</th><th>${escapeHtml(t.score)}</th><th>N / D</th><th>Weight</th></tr></thead><tbody>${rows(manager.components || [], (component) => `<tr><td>${escapeHtml(componentName(component.key, language))}</td><td>${component.score ?? '-'}</td><td>${component.numerator}/${component.denominator}</td><td>${component.appliedWeight}%</td></tr>`, 4)}</tbody></table>${managerEvidenceHtml(manager)}</section>`).join('')}
  <h2>${escapeHtml(t.evidence)}</h2><table><thead><tr><th>${escapeHtml(t.manager)}</th><th>${escapeHtml(t.order)}</th><th>${escapeHtml(t.cohort)}</th><th>${escapeHtml(t.outcome)}</th><th>${escapeHtml(t.reason)}</th></tr></thead><tbody>${rows(carryForward, (item) => `<tr><td>${escapeHtml(item.managerName || '')}</td><td>${escapeHtml(item.requestNumber || item.id)}</td><td>${escapeHtml(item.cohort)}</td><td>${escapeHtml(item.outcome)}</td><td>${escapeHtml([item.reasonCategory, ...(item.risks || [])].filter(Boolean).join(' | '))}</td></tr>`, 5)}</tbody></table>
  <h2>${escapeHtml(t.actions)}</h2><table><thead><tr><th>${escapeHtml(t.manager)}</th><th>${escapeHtml(t.explanation)}</th><th>${escapeHtml(t.corrective)}</th><th>${escapeHtml(t.owner)}</th><th>${escapeHtml(t.due)}</th></tr></thead><tbody>${rows(report.managementActions || [], (action) => `<tr><td>${escapeHtml((managers.find((m) => Number(m.managerTechnicianId) === Number(action.managerTechnicianId)) || {}).managerName || '-')}</td><td>${escapeHtml(action.explanation)}</td><td>${escapeHtml(action.correctiveAction)}</td><td>${escapeHtml(action.responsiblePerson)}</td><td>${escapeHtml(action.followUpDate || '')}</td></tr>`, 5)}</tbody></table>
  <h2>${escapeHtml(t.followUps)}</h2><table><thead><tr><th>${escapeHtml(t.manager)}</th><th>${escapeHtml(t.corrective)}</th><th>${escapeHtml(t.owner)}</th><th>${escapeHtml(t.due)}</th></tr></thead><tbody>${rows((report.actionItems || []).filter((item) => item.status === 'open'), (item) => `<tr><td>${escapeHtml(resolveManagerName(item, managers, language))}</td><td>${escapeHtml(item.correctiveAction)}</td><td>${escapeHtml(item.responsiblePerson)}</td><td>${escapeHtml(item.followUpDate || '')}</td></tr>`, 4)}</tbody></table>
  <div class="policy"><strong>${escapeHtml(t.policy)} v${Number(report.policy?.version || 0)}</strong><br><span class="policy-code">${escapeHtml(JSON.stringify(report.policy?.weights || {}))}</span></div></main><footer>${escapeHtml(t.title)}</footer></body></html>`;
}

export function printEndOfDayReport(report, options = {}) {
  const popup = window.open('', '_blank');
  if (!popup) throw new Error('Unable to open the printable report window.');
  popup.opener = null;
  popup.document.open();
  popup.document.write(buildEndOfDayPrintHtml(report, options));
  popup.document.close();
  popup.addEventListener('load', () => { popup.focus(); popup.print(); }, { once: true });
}
