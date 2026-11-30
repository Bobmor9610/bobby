import { resolveManagerName } from './managementActions';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character]));

const copies = {
  ar: { title: 'تقرير أداء نهاية اليوم', executive: 'الملخص التنفيذي', date: 'تاريخ التشغيل', total: 'إجمالي حمل العمل', completed: 'المكتمل', carry: 'المرحّل', managers: 'أداء مديري الفرق الفنية', manager: 'مدير الفريق', score: 'الدرجة', confidence: 'الثقة', direction: 'الاتجاه', status: 'التصنيف', components: 'مكونات القياس', evidence: 'الأعمال المرحلة', order: 'الطلب', cohort: 'الفئة', outcome: 'النتيجة', reason: 'السبب والمخاطر', policy: 'سياسة القياس', actions: 'إجراءات الإدارة', followUps: 'إجراءات سابقة مفتوحة', explanation: 'التفسير', corrective: 'الإجراء التصحيحي', owner: 'المسؤول', due: 'موعد المتابعة', page: 'صفحة' },
  en: { title: 'End-of-Day Performance Report', executive: 'Executive summary', date: 'Operational date', total: 'Total workload', completed: 'Completed', carry: 'Carry-forward', managers: 'Technical Team Manager Performance', manager: 'Team manager', score: 'Score', confidence: 'Confidence', direction: 'Direction', status: 'Status', components: 'Measurement components', evidence: 'Carry-forward evidence', order: 'Order', cohort: 'Cohort', outcome: 'Outcome', reason: 'Reason and risks', policy: 'Scoring policy', actions: 'Management actions', followUps: 'Open follow-up actions', explanation: 'Explanation', corrective: 'Corrective action', owner: 'Owner', due: 'Follow-up date', page: 'Page' },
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
  const carryForward = report.allCarryForward || managers.flatMap((manager) => (manager.carryForward || []).map((item) => ({ ...item, managerName: manager.managerName })));
  return `<!doctype html><html lang="${language}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escapeHtml(title || t.title)}</title><style>
  @page{size:A4;margin:15mm 12mm 17mm}*{box-sizing:border-box}body{font-family:"Noto Sans Arabic","DejaVu Sans",Arial,sans-serif;color:#173c35;margin:0;font-size:10.5pt;line-height:1.5}header{border-bottom:3px solid #19735f;padding-bottom:8px;margin-bottom:14px}h1{font-size:21pt;margin:0}h2{font-size:15pt;margin:18px 0 8px;color:#14584d}.meta{color:#526b66}.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.kpi{border:1px solid #cbded9;border-radius:8px;padding:9px}.kpi strong{display:block;font-size:18pt}table{width:100%;border-collapse:collapse;margin:7px 0 14px;table-layout:fixed}th,td{border:1px solid #cbd6d3;padding:5px;vertical-align:top;overflow-wrap:anywhere}th{background:#e8f4f1;color:#123e37}tr{break-inside:avoid}.manager{break-inside:avoid}.manager h3{margin:10px 0 4px}.policy{font-size:9pt;background:#f4f7f6;padding:8px;border-radius:7px}.policy-code{direction:ltr;unicode-bidi:embed;display:inline-block}footer{margin-top:10px;text-align:center;color:#667b76;font-size:8pt}</style></head><body>
  <header><h1>${escapeHtml(title || t.title)}</h1><div class="meta">${escapeHtml(t.date)}: ${escapeHtml(report.operationalDate || '')} | ${escapeHtml(report.reportFingerprint || '')}</div></header>
  <main><h2>${escapeHtml(t.executive)}</h2><div class="kpis"><div class="kpi"><span>${escapeHtml(t.total)}</span><strong>${Number(workload.total || 0)}</strong></div><div class="kpi"><span>${escapeHtml(t.completed)}</span><strong>${Number(outcomes.completed || 0)}</strong></div><div class="kpi"><span>${escapeHtml(t.carry)}</span><strong>${Number(workload.carryForward || 0)}</strong></div></div>
  <h2>${escapeHtml(t.managers)}</h2><table><thead><tr><th>${escapeHtml(t.manager)}</th><th>${escapeHtml(t.score)}</th><th>${escapeHtml(t.status)}</th><th>${escapeHtml(t.direction)}</th><th>${escapeHtml(t.confidence)}</th></tr></thead><tbody>${rows(managers, (manager) => `<tr><td>${escapeHtml(manager.managerName)}</td><td>${manager.score ?? '-'}</td><td>${escapeHtml(manager.label)}</td><td>${escapeHtml(manager.direction?.direction || '')}</td><td>${escapeHtml(manager.confidence)}</td></tr>`, 5)}</tbody></table>
  ${managers.map((manager) => `<section class="manager"><h3>${escapeHtml(manager.managerName)} - ${escapeHtml(t.components)}</h3><table><thead><tr><th>${escapeHtml(t.components)}</th><th>${escapeHtml(t.score)}</th><th>N / D</th><th>Weight</th></tr></thead><tbody>${rows(manager.components || [], (component) => `<tr><td>${escapeHtml(component.key)}</td><td>${component.score ?? '-'}</td><td>${component.numerator}/${component.denominator}</td><td>${component.appliedWeight}%</td></tr>`, 4)}</tbody></table></section>`).join('')}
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
