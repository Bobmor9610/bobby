import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FiAlertTriangle, FiCalendar, FiCheckCircle, FiRefreshCw } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';

const copy = {
  en: {
    title: 'Project command center',
    subtitle: 'Approved commitments, current source state, and decisions that need an owner. Execution progress appears only after real execution records exist.',
    loading: 'Loading project command center...',
    failed: 'Could not load the project command center.',
    retry: 'Retry',
    noPlan: 'No project plan is approved yet',
    noPlanHint: 'Complete the planning profile, generate a proposal, then approve it before using target dates operationally.',
    late: 'Approved plan is late',
    onTrack: 'Approved plan is within the required date',
    proposalRisk: 'Proposal requires approval',
    expected: 'Expected completion',
    required: 'Required completion',
    opportunity: 'Opportunity date',
    planVersion: 'Displayed plan',
    approvedVersion: 'Approved version',
    proposedVersion: 'Proposed version',
    source: 'School source',
    schools: 'schools',
    units: 'units',
    availableTeams: 'Available teams',
    decisions: 'Decisions requiring attention',
    decisionCount: (count) => `${count} ${count === 1 ? 'decision requires' : 'decisions require'} attention`,
    noDecisions: 'No planning decision is currently blocking the approved dates.',
    staleSource: (source, approved) => `School registry revision ${source} is newer than approved plan revision ${approved}`,
    staleAction: 'Generate and approve a new plan before relying on its dates.',
    generateUpdated: 'Generate updated plan',
    generatingUpdated: 'Generating updated plan...',
    generatedUpdated: 'An updated proposal was generated. Review and approve it in Planning and versions.',
    waves: 'Parallel delivery waves',
    wave: 'Wave',
    teams: 'teams',
    areaPlan: 'Area commitments',
    area: 'Area',
    schoolCount: 'Unique schools in source',
    windowUnits: 'Window units',
    splitUnits: 'Split units',
    teamDays: 'Team-days',
    allocation: 'Team allocation',
    dates: 'Committed dates',
    risk: 'Risk',
    slack: 'Slack',
    workingDays: 'working days',
    recommended: 'recommended',
    noAreas: 'Area dates will appear after a proposal is generated.',
  },
  ar: {
    title: 'مركز قيادة المشروع',
    subtitle: 'الالتزامات المعتمدة وحالة المصدر الحالية والقرارات التي تحتاج مسؤولًا. لا يظهر تقدم التنفيذ إلا بعد وجود سجلات تنفيذ حقيقية.',
    loading: 'جارٍ تحميل مركز قيادة المشروع...',
    failed: 'تعذر تحميل مركز قيادة المشروع.',
    retry: 'إعادة المحاولة',
    noPlan: 'لا توجد خطة مشروع معتمدة بعد',
    noPlanHint: 'أكمل ملف التخطيط وأنشئ مقترحًا ثم اعتمده قبل استخدام التواريخ تشغيليًا.',
    late: 'الخطة المعتمدة متأخرة',
    onTrack: 'الخطة المعتمدة ضمن التاريخ المطلوب',
    proposalRisk: 'المقترح يحتاج اعتمادًا',
    expected: 'الإكمال المتوقع',
    required: 'الإكمال المطلوب',
    opportunity: 'تاريخ فرصة التحسين',
    planVersion: 'الخطة المعروضة',
    approvedVersion: 'النسخة المعتمدة',
    proposedVersion: 'النسخة المقترحة',
    source: 'مصدر المدارس',
    schools: 'مدرسة',
    units: 'مكيف',
    availableTeams: 'الفرق المتاحة',
    decisions: 'قرارات تحتاج متابعة',
    decisionCount: (count) => `${formatNumber(count, 'ar')} قرار يحتاج متابعة`,
    noDecisions: 'لا يوجد قرار تخطيطي يعيق التواريخ المعتمدة حاليًا.',
    staleSource: (source, approved) => `نسخة سجل المدارس ${formatNumber(source, 'ar')} أحدث من نسخة الخطة المعتمدة ${formatNumber(approved, 'ar')}`,
    staleAction: 'أنشئ خطة جديدة واعتمدها قبل الاعتماد على تواريخها.',
    generateUpdated: 'إنشاء خطة محدثة',
    generatingUpdated: 'جارٍ إنشاء خطة محدثة...',
    generatedUpdated: 'تم إنشاء مقترح محدث. راجعه واعتمده من التخطيط والإصدارات.',
    waves: 'موجات التنفيذ المتوازي',
    wave: 'الموجة',
    teams: 'فرق',
    areaPlan: 'التزامات المناطق',
    area: 'المنطقة',
    schoolCount: 'المدارس الفريدة في المصدر',
    windowUnits: 'مكيفات الشباك',
    splitUnits: 'مكيفات الإسبليت',
    teamDays: 'أيام الفرق',
    allocation: 'توزيع الفرق',
    dates: 'التواريخ المعتمدة',
    risk: 'المخاطر',
    slack: 'الهامش',
    workingDays: 'أيام عمل',
    recommended: 'مقترح',
    noAreas: 'ستظهر تواريخ المناطق بعد إنشاء مقترح خطة.',
  },
};

const decisionCopy = {
  en: {
    missing_source: ['School source is missing', 'Commit a validated school registry before planning.'],
    missing_productivity: ['Planning assumptions are incomplete', 'Save team capacity, dates, and productivity assumptions.'],
    plan_approval_required: ['The latest dates are not approved', 'Review the proposal and approve it before operational use.'],
    source_variance: ['Approved plan uses an older school source', 'Generate a replacement plan from the latest committed registry.'],
    deadline_miss: ['Required completion date will be missed', 'Add capacity, change sequencing, or approve a revised deadline.'],
    team_shortage: ['Available teams are below planned demand', 'Increase teams or reduce simultaneous area allocation.'],
    deadline_buffer_thin: ['Deadline buffer is thin', 'Keep contingency capacity and monitor the high-risk waves.'],
    manual_parallel_constraint: ['Manual parallel grouping limits the schedule', 'Review area wave constraints before approval.'],
  },
  ar: {
    missing_source: ['مصدر المدارس غير موجود', 'اعتمد سجل مدارس تم التحقق منه قبل التخطيط.'],
    missing_productivity: ['افتراضات التخطيط غير مكتملة', 'احفظ طاقة الفرق والتواريخ وافتراضات الإنتاجية.'],
    plan_approval_required: ['التواريخ الأخيرة غير معتمدة', 'راجع المقترح واعتمده قبل استخدامه تشغيليًا.'],
    source_variance: ['الخطة المعتمدة تستخدم مصدر مدارس أقدم', 'أنشئ خطة بديلة من أحدث سجل مدارس معتمد.'],
    deadline_miss: ['لن يتحقق تاريخ الإكمال المطلوب', 'زد الطاقة أو عدّل التسلسل أو اعتمد موعدًا جديدًا.'],
    team_shortage: ['الفرق المتاحة أقل من احتياج الخطة', 'زد الفرق أو خفّض المناطق المتزامنة.'],
    deadline_buffer_thin: ['هامش الموعد ضعيف', 'احتفظ بطاقة احتياطية وراقب الموجات الأعلى مخاطرة.'],
    manual_parallel_constraint: ['مجموعات التوازي اليدوية تقيد الجدول', 'راجع قيود موجات المناطق قبل الاعتماد.'],
  },
};

const riskCopy = {
  en: { green: 'On track', amber: 'Watch', red: 'Late', blocked: 'Blocked' },
  ar: { green: 'ضمن الخطة', amber: 'تحتاج مراقبة', red: 'متأخرة', blocked: 'متوقفة' },
};

export default function ProjectCommandCenter({ projectId, lang = 'en' }) {
  const ui = copy[lang] || copy.en;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [generating, setGenerating] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      setData(await coreRepository.projects.getCommandCenter(projectId));
    } catch (nextError) {
      setError(nextError?.response?.data?.message || ui.failed);
    } finally {
      setLoading(false);
    }
  }, [projectId, ui.failed]);

  useEffect(() => { void load(); }, [load]);

  const generateUpdatedPlan = async () => {
    setGenerating(true);
    setMessage('');
    try {
      await coreRepository.projects.proposePlan(projectId);
      await load();
      setMessage(ui.generatedUpdated);
    } catch (nextError) {
      setMessage(nextError?.response?.data?.message || ui.failed);
    } finally {
      setGenerating(false);
    }
  };

  const displayPlan = data?.approvedPlan || data?.latestProposal || null;
  const decisions = useMemo(() => Array.isArray(data?.decisions) ? data.decisions : [], [data?.decisions]);
  const critical = decisions.some((item) => ['critical', 'blocked'].includes(item.severity));
  const isLate = displayPlan?.riskLevel === 'red' || decisions.some((item) => item.code === 'deadline_miss');

  if (loading) return <section className="project-panel project-command-center" dir={lang === 'ar' ? 'rtl' : 'ltr'} role="status">{ui.loading}</section>;
  if (error) return <section className="project-panel project-command-center" dir={lang === 'ar' ? 'rtl' : 'ltr'}><p role="alert">{error}</p><button type="button" onClick={load}><FiRefreshCw /> {ui.retry}</button></section>;

  return (
    <section className="project-command-center" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="project-panel project-command-header">
        <div><h2>{ui.title}</h2><h3>{displayPlan ? (isLate ? ui.late : data.approvedPlan ? ui.onTrack : ui.proposalRisk) : ui.noPlan}</h3><span>{displayPlan ? ui.subtitle : ui.noPlanHint}</span></div>
        <div className={`project-command-risk project-command-risk-${displayPlan?.riskLevel || (critical ? 'blocked' : 'amber')}`}>
          {critical || isLate ? <FiAlertTriangle /> : <FiCheckCircle />}
          <strong>{riskLabel(displayPlan?.riskLevel || (critical ? 'blocked' : 'amber'), lang)}</strong>
        </div>
      </header>

      <div className="project-command-kpis">
        <CommandFact icon={FiCalendar} label={ui.expected} value={formatDate(displayPlan?.expectedCompletionDate, lang)} />
        <CommandFact label={ui.required} value={formatDate(displayPlan?.requiredCompletionDate || data.profile?.requiredCompletionDate, lang)} />
        <CommandFact label={ui.opportunity} value={formatDate(displayPlan?.opportunityCompletionDate, lang)} />
        <CommandFact label={ui.planVersion} value={displayPlan ? `${data.approvedPlan ? ui.approvedVersion : ui.proposedVersion} ${formatNumber(displayPlan.versionNumber, lang)}` : '—'} />
        <CommandFact label={ui.source} value={`${formatNumber(data.source?.schoolCount, lang)} ${ui.schools} · ${formatNumber(Number(data.source?.windowUnits || 0) + Number(data.source?.splitUnits || 0), lang)} ${ui.units}`} />
        <CommandFact label={ui.availableTeams} value={formatNumber(data.profile?.availableTeamCount, lang)} />
      </div>

      {data.source?.isNewerThanApprovedPlan ? (
        <div className="project-source-stale" role="alert">
          <FiAlertTriangle />
          <div><strong>{ui.staleSource(data.source.revision, data.approvedPlan?.sourceRevision)}</strong><span>{ui.staleAction}</span><button disabled={generating} type="button" onClick={generateUpdatedPlan}>{generating ? ui.generatingUpdated : ui.generateUpdated}</button></div>
        </div>
      ) : null}
      <div className="project-command-message" aria-live="polite">{message}</div>

      <section className="project-panel project-command-decisions">
        <div className="project-section-heading"><div><p>{ui.decisions}</p><h3>{decisions.length ? ui.decisionCount(decisions.length) : ui.noDecisions}</h3></div></div>
        {decisions.length ? <div className="project-decision-list">{decisions.map((item) => <Decision key={item.code} item={item} lang={lang} />)}</div> : null}
      </section>

      <section className="project-panel project-command-waves">
        <div className="project-section-heading"><div><p>{ui.waves}</p><h3>{ui.waves}</h3></div></div>
        <div className="project-wave-list">{(data.waves || []).map((wave) => (
          <article key={wave.wave}><strong>{ui.wave} {formatNumber(wave.wave, lang)}</strong><span>{formatNumber(wave.teamCount, lang)} {ui.teams}</span><small>{wave.areas.map((area) => area.areaName).filter(Boolean).join(' · ')}</small></article>
        ))}</div>
      </section>

      <section className="project-panel project-command-areas">
        <div className="project-section-heading"><div><p>{ui.areaPlan}</p><h3>{ui.areaPlan}</h3></div></div>
        {(data.areaRows || []).length ? <div className="project-table-wrap"><table className="project-plan-table"><thead><tr><th>{ui.area}</th><th>{ui.schoolCount}</th><th>{ui.windowUnits}</th><th>{ui.splitUnits}</th><th>{ui.teamDays}</th><th>{ui.allocation}</th><th>{ui.wave}</th><th>{ui.dates}</th><th>{ui.slack}</th><th>{ui.risk}</th></tr></thead><tbody>{data.areaRows.map((area) => <tr key={area.projectAreaId}><td><strong>{area.areaName || `#${area.projectAreaId}`}</strong></td><td>{formatNumber(area.schoolCount, lang)}</td><td>{formatNumber(area.windowUnits, lang)}</td><td>{formatNumber(area.splitUnits, lang)}</td><td>{formatNumber(area.bufferedTeamDays, lang)}</td><td><strong>{formatNumber(area.approvedTeamCount || area.recommendedTeamCount, lang)} {ui.teams}</strong><small>{formatNumber(area.recommendedTeamCount, lang)} {ui.recommended}</small></td><td>{formatNumber(area.parallelWave, lang)}</td><td><strong>{formatDate(area.approvedStartDate || area.proposedStartDate, lang)}</strong><small>{formatDate(area.approvedCompletionDate || area.proposedCompletionDate, lang)}</small></td><td><strong>{formatNumber(area.slackWorkingDays, lang)}</strong><small>{ui.workingDays}</small></td><td className={`project-risk-${area.riskLevel}`}>{riskLabel(area.riskLevel, lang)}</td></tr>)}</tbody></table></div> : <p className="project-muted project-no-areas">{ui.noAreas}</p>}
      </section>
    </section>
  );
}

function CommandFact({ icon: Icon, label, value }) {
  return <article className="project-panel"><span>{Icon ? <Icon /> : null}{label}</span><strong>{value || '—'}</strong></article>;
}

function Decision({ item, lang }) {
  const known = decisionCopy[lang]?.[item.code] || [item.code, ''];
  return <article className={`project-decision project-decision-${item.severity}`}><FiAlertTriangle /><div><strong>{known[0]}</strong><span>{known[1]}</span></div></article>;
}

function riskLabel(risk, lang) {
  return riskCopy[lang]?.[risk] || risk || '—';
}

function formatNumber(value, lang) {
  if (value === null || value === undefined || value === '') return '—';
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value));
}

function formatDate(value, lang) {
  if (!value) return '—';
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
}
