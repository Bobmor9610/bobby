import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FiAlertTriangle, FiCheckCircle, FiRefreshCw, FiSave } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';

const text = {
  en: {
    title: 'Planning assumptions and versions',
    subtitle: 'The committed plan uses conservative measured rates. Opportunity dates are shown separately and are never approved automatically.',
    loading: 'Loading planning profile...',
    loadFailed: 'Could not load project planning.',
    retry: 'Retry',
    windowRate: 'Window productivity',
    splitRate: 'Split productivity',
    teams: 'Available teams',
    buffer: 'Risk buffer %',
    mobilization: 'Mobilization working days',
    start: 'Plan start date',
    deadline: 'Required completion date',
    weekdays: 'Working weekdays',
    holidays: 'Non-working dates (comma separated)',
    reason: 'Reason for productivity change',
    reasonPlaceholder: 'Required when raising the committed rates',
    save: 'Save assumptions',
    saving: 'Saving...',
    saved: 'Planning assumptions saved.',
    conflict: 'This profile changed elsewhere. The latest version was loaded for comparison; your unsaved draft remains visible.',
    officialWindow: '7 window units / team / day',
    officialSplit: '4 split units / team / day',
    opportunity: 'Opportunity: 8 window, 5 split',
    generate: 'Generate proposal',
    generating: 'Generating...',
    noPlans: 'No proposal has been generated yet.',
    proposed: 'Latest proposed plan',
    approved: 'Approved plan',
    expected: 'Expected completion',
    opportunityDate: 'Opportunity completion',
    required: 'Required completion',
    risk: 'Risk',
    areaPlan: 'Area proposal and approval overrides',
    area: 'Area',
    wave: 'Wave',
    recommendedTeams: 'Recommended teams',
    approvedTeams: 'Approved teams',
    proposedDates: 'Proposed dates',
    approvedStart: 'Approved start',
    approvedCompletion: 'Approved completion',
    approvalReason: 'Approval reason',
    approve: 'Approve plan',
    approving: 'Approving...',
    approvedMessage: 'Plan approved.',
    reasonRequired: 'Enter at least 10 characters to explain the override.',
    profileRequired: 'Save a complete planning profile before generating a proposal.',
    staleProposal: 'The planning assumptions changed after this proposal was generated. Generate a new proposal before approval.',
    invalidOverride: 'Every approved team count must be positive and each completion must be on or after its start.',
    version: 'Plan version',
    sourceRevision: 'Source revision',
    profileVersion: 'Assumptions version',
  },
  ar: {
    title: 'افتراضات التخطيط وإصدارات الخطة',
    subtitle: 'تعتمد الخطة الرسمية إنتاجية محافظة مقاسة. يعرض سيناريو الفرصة منفصلًا ولا يعتمد تلقائيًا.',
    loading: 'جارٍ تحميل ملف التخطيط...',
    loadFailed: 'تعذر تحميل تخطيط المشروع.',
    retry: 'إعادة المحاولة',
    windowRate: 'إنتاجية مكيف الشباك',
    splitRate: 'إنتاجية مكيف الإسبليت',
    teams: 'الفرق المتاحة',
    buffer: 'هامش المخاطر %',
    mobilization: 'أيام التجهيز الفعلية',
    start: 'تاريخ بدء الخطة',
    deadline: 'تاريخ الإكمال المطلوب',
    weekdays: 'أيام العمل',
    holidays: 'تواريخ التوقف مفصولة بفاصلة',
    reason: 'سبب تعديل الإنتاجية',
    reasonPlaceholder: 'إلزامي عند رفع الإنتاجية المعتمدة',
    save: 'حفظ الافتراضات',
    saving: 'جارٍ الحفظ...',
    saved: 'تم حفظ افتراضات التخطيط.',
    conflict: 'تم تعديل الملف من مكان آخر. حُمّلت النسخة الأحدث للمقارنة وبقيت مسودتك غير المحفوظة ظاهرة.',
    officialWindow: '7 مكيف شباك / فريق / يوم',
    officialSplit: '4 مكيف إسبليت / فريق / يوم',
    opportunity: 'فرصة التحسين: 8 شباك، 5 إسبليت',
    generate: 'إنشاء مقترح خطة',
    generating: 'جارٍ إنشاء المقترح...',
    noPlans: 'لم يُنشأ مقترح خطة بعد.',
    proposed: 'أحدث خطة مقترحة',
    approved: 'الخطة المعتمدة',
    expected: 'الإكمال المتوقع',
    opportunityDate: 'إكمال سيناريو الفرصة',
    required: 'الإكمال المطلوب',
    risk: 'المخاطر',
    areaPlan: 'مقترح المناطق وتعديلات الاعتماد',
    area: 'المنطقة',
    wave: 'الموجة',
    recommendedTeams: 'الفرق المقترحة',
    approvedTeams: 'الفرق المعتمدة',
    proposedDates: 'التواريخ المقترحة',
    approvedStart: 'البداية المعتمدة',
    approvedCompletion: 'الإكمال المعتمد',
    approvalReason: 'سبب الاعتماد والتعديل',
    approve: 'اعتماد الخطة',
    approving: 'جارٍ الاعتماد...',
    approvedMessage: 'تم اعتماد الخطة.',
    reasonRequired: 'أدخل سببًا من 10 أحرف على الأقل لتوضيح التعديل.',
    profileRequired: 'احفظ ملف تخطيط مكتمل قبل إنشاء المقترح.',
    staleProposal: 'تغيرت افتراضات التخطيط بعد إنشاء هذا المقترح. أنشئ مقترحًا جديدًا قبل الاعتماد.',
    invalidOverride: 'يجب أن يكون عدد الفرق المعتمدة موجبًا وأن يكون تاريخ الإكمال مساويًا للبداية أو بعدها.',
    version: 'إصدار الخطة',
    sourceRevision: 'مراجعة المصدر',
    profileVersion: 'نسخة الافتراضات',
  },
};

const weekdayLabels = {
  en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  ar: ['الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'],
};

const emptyForm = {
  expectedVersion: 0,
  windowUnitsPerTeamDay: 7,
  splitUnitsPerTeamDay: 4,
  workingIsoWeekdays: [7, 1, 2, 3, 4],
  nonWorkingDatesText: '',
  mobilizationWorkingDays: 1,
  riskBufferPercent: 15,
  availableTeamCount: '',
  planStartDate: '',
  requiredCompletionDate: '',
  productivityChangeReason: '',
};

export default function ProjectPlanningPanel({ projectId, lang = 'en', onPlanChanged = () => {} }) {
  const ui = text[lang] || text.en;
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [approving, setApproving] = useState(false);
  const [overrides, setOverrides] = useState({});
  const [approvalReason, setApprovalReason] = useState('');

  const load = useCallback(async ({ preserveForm = false } = {}) => {
    setError('');
    const [profilePayload, planPayload] = await Promise.all([
      coreRepository.projects.getPlanningProfile(projectId),
      coreRepository.projects.listPlans(projectId, { page: 1, pageSize: 20 }),
    ]);
    const nextProfile = profilePayload.profile;
    setProfile(nextProfile);
    setPlans(Array.isArray(planPayload.plans) ? planPayload.plans : []);
    if (!preserveForm) setForm(profileToForm(nextProfile));
  }, [projectId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    load().catch((nextError) => {
      if (active) setError(nextError?.response?.data?.message || ui.loadFailed);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [load, ui.loadFailed]);

  const approvedPlan = plans.find((plan) => plan.status === 'approved') || null;
  const latestProposal = plans.find((plan) => (
    plan.status === 'proposed'
    && (!approvedPlan || Number(plan.versionNumber) > Number(approvedPlan.versionNumber))
  )) || null;

  useEffect(() => {
    if (!latestProposal) {
      setOverrides({});
      return;
    }
    setOverrides(Object.fromEntries((latestProposal.areaItems || []).map((item) => [item.projectAreaId, {
      approvedTeamCount: item.recommendedTeamCount,
      approvedStartDate: item.proposedStartDate,
      approvedCompletionDate: item.proposedCompletionDate,
    }])));
    setApprovalReason('');
  }, [latestProposal?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const elevatedRates = Number(form.windowUnitsPerTeamDay) !== 7 || Number(form.splitUnitsPerTeamDay) !== 4;
  const profileValid = Number(form.availableTeamCount) > 0
    && form.planStartDate
    && form.requiredCompletionDate
    && form.requiredCompletionDate >= form.planStartDate
    && form.workingIsoWeekdays.length > 0
    && (!elevatedRates || form.productivityChangeReason.trim().length >= 10);
  const changedOverrides = useMemo(() => {
    if (!latestProposal) return [];
    return (latestProposal.areaItems || []).filter((item) => {
      const next = overrides[item.projectAreaId] || {};
      return Number(next.approvedTeamCount) !== Number(item.recommendedTeamCount)
        || next.approvedStartDate !== item.proposedStartDate
        || next.approvedCompletionDate !== item.proposedCompletionDate;
    }).map((item) => ({ projectAreaId: item.projectAreaId, ...overrides[item.projectAreaId] }));
  }, [latestProposal, overrides]);
  const proposalCurrent = Boolean(
    latestProposal
    && profile
    && Number(latestProposal.profileVersion) === Number(profile.version),
  );
  const overridesValid = !latestProposal || (latestProposal.areaItems || []).every((item) => {
    const value = overrides[item.projectAreaId] || {};
    return Number.isInteger(Number(value.approvedTeamCount))
      && Number(value.approvedTeamCount) > 0
      && Boolean(value.approvedStartDate)
      && Boolean(value.approvedCompletionDate)
      && value.approvedCompletionDate >= value.approvedStartDate;
  });
  const approvalValid = Boolean(latestProposal)
    && proposalCurrent
    && overridesValid
    && (!changedOverrides.length || approvalReason.trim().length >= 10);

  const updateForm = (field, value) => setForm((current) => ({ ...current, [field]: value }));

  const saveProfile = async (event) => {
    event.preventDefault();
    if (!profileValid) return;
    setSaving(true);
    setMessage('');
    try {
      const result = await coreRepository.projects.updatePlanningProfile(projectId, formToPayload(form));
      setProfile(result.profile);
      setForm(profileToForm(result.profile));
      setMessage(ui.saved);
      onPlanChanged();
    } catch (nextError) {
      if (nextError?.response?.status === 409) {
        const latest = await coreRepository.projects.getPlanningProfile(projectId);
        setProfile(latest.profile);
        setMessage(ui.conflict);
      } else {
        setMessage(nextError?.response?.data?.message || ui.loadFailed);
      }
    } finally {
      setSaving(false);
    }
  };

  const generateProposal = async () => {
    if (!profile?.isPersisted) {
      setMessage(ui.profileRequired);
      return;
    }
    setGenerating(true);
    setMessage('');
    try {
      await coreRepository.projects.proposePlan(projectId);
      const result = await coreRepository.projects.listPlans(projectId, { page: 1, pageSize: 20 });
      setPlans(result.plans || []);
      onPlanChanged();
    } catch (nextError) {
      if (nextError?.response?.status === 409) {
        await load();
        setMessage(ui.staleProposal);
      } else {
        setMessage(nextError?.response?.data?.message || ui.loadFailed);
      }
    } finally {
      setGenerating(false);
    }
  };

  const approve = async () => {
    if (!approvalValid) return;
    setApproving(true);
    setMessage('');
    try {
      await coreRepository.projects.approvePlan(projectId, {
        planVersionId: latestProposal.id,
        expectedSourceRevision: latestProposal.sourceRevision,
        overrides: changedOverrides,
        approvalReason: approvalReason.trim(),
      });
      const result = await coreRepository.projects.listPlans(projectId, { page: 1, pageSize: 20 });
      setPlans(result.plans || []);
      setMessage(ui.approvedMessage);
      onPlanChanged();
    } catch (nextError) {
      if (nextError?.response?.status === 409) {
        await load();
        setMessage(ui.staleProposal);
      } else {
        setMessage(nextError?.response?.data?.message || ui.loadFailed);
      }
    } finally {
      setApproving(false);
    }
  };

  if (loading) return <section className="project-panel project-planning-panel" dir={lang === 'ar' ? 'rtl' : 'ltr'} role="status">{ui.loading}</section>;
  if (error) {
    return (
      <section className="project-panel project-planning-panel" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <p role="alert">{error}</p>
        <button type="button" onClick={() => { setLoading(true); load().finally(() => setLoading(false)); }}><FiRefreshCw /> {ui.retry}</button>
      </section>
    );
  }

  return (
    <section className="project-planning-panel" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="project-panel project-planning-header">
        <div><h2>{ui.title}</h2><p>{ui.subtitle}</p></div>
        <div className="project-rate-contract" aria-label={ui.subtitle}>
          <strong>{ui.officialWindow}</strong>
          <strong>{ui.officialSplit}</strong>
          <span>{ui.opportunity}</span>
        </div>
      </header>

      <form className="project-panel project-planning-form" onSubmit={saveProfile}>
        <label><span>{ui.windowRate}</span><select aria-label={ui.windowRate} value={form.windowUnitsPerTeamDay} onChange={(event) => updateForm('windowUnitsPerTeamDay', Number(event.target.value))}><option value="7">7</option><option value="8">8</option></select></label>
        <label><span>{ui.splitRate}</span><select aria-label={ui.splitRate} value={form.splitUnitsPerTeamDay} onChange={(event) => updateForm('splitUnitsPerTeamDay', Number(event.target.value))}><option value="4">4</option><option value="5">5</option></select></label>
        <label><span>{ui.teams}</span><input aria-label={ui.teams} min="1" max="1000" type="number" value={form.availableTeamCount} onChange={(event) => updateForm('availableTeamCount', event.target.value)} /></label>
        <label><span>{ui.buffer}</span><input aria-label={ui.buffer} min="0" max="100" step="0.1" type="number" value={form.riskBufferPercent} onChange={(event) => updateForm('riskBufferPercent', event.target.value)} /></label>
        <label><span>{ui.mobilization}</span><input aria-label={ui.mobilization} min="0" max="30" type="number" value={form.mobilizationWorkingDays} onChange={(event) => updateForm('mobilizationWorkingDays', event.target.value)} /></label>
        <label><span>{ui.start}</span><input aria-label={ui.start} type="date" value={form.planStartDate} onChange={(event) => updateForm('planStartDate', event.target.value)} /></label>
        <label><span>{ui.deadline}</span><input aria-label={ui.deadline} min={form.planStartDate || undefined} type="date" value={form.requiredCompletionDate} onChange={(event) => updateForm('requiredCompletionDate', event.target.value)} /></label>
        <fieldset className="project-planning-weekdays"><legend>{ui.weekdays}</legend>{weekdayLabels[lang === 'ar' ? 'ar' : 'en'].map((label, index) => { const day = index + 1; return <label key={day}><input checked={form.workingIsoWeekdays.includes(day)} type="checkbox" onChange={() => updateForm('workingIsoWeekdays', toggleNumber(form.workingIsoWeekdays, day))} />{label}</label>; })}</fieldset>
        <label className="project-planning-wide"><span>{ui.holidays}</span><input aria-label={ui.holidays} value={form.nonWorkingDatesText} onChange={(event) => updateForm('nonWorkingDatesText', event.target.value)} /></label>
        <label className="project-planning-wide"><span>{ui.reason}</span><textarea aria-label={ui.reason} placeholder={ui.reasonPlaceholder} rows="3" value={form.productivityChangeReason} onChange={(event) => updateForm('productivityChangeReason', event.target.value)} /></label>
        {elevatedRates && form.productivityChangeReason.trim().length < 10 ? <p className="project-planning-validation"><FiAlertTriangle /> {ui.reasonRequired}</p> : null}
        <div className="project-planning-actions"><button disabled={!profileValid || saving} type="submit"><FiSave /> {saving ? ui.saving : ui.save}</button><button disabled={!profile?.isPersisted || generating} type="button" onClick={generateProposal}>{generating ? ui.generating : ui.generate}</button></div>
      </form>

      <div className="project-planning-message" aria-live="polite">{message}</div>

      <div className="project-plan-comparison">
        <PlanSummary label={ui.approved} plan={approvedPlan} ui={ui} />
        <PlanSummary label={ui.proposed} plan={latestProposal} ui={ui} empty={ui.noPlans} />
      </div>

      {latestProposal ? (
        <section className="project-panel project-plan-approval">
          <h3>{ui.areaPlan}</h3>
          {!proposalCurrent ? <p className="project-planning-validation" role="alert"><FiAlertTriangle /> {ui.staleProposal}</p> : null}
          {!overridesValid ? <p className="project-planning-validation" role="alert"><FiAlertTriangle /> {ui.invalidOverride}</p> : null}
          <div className="project-table-wrap">
            <table className="project-plan-table">
              <thead><tr><th>{ui.area}</th><th>{ui.wave}</th><th>{ui.recommendedTeams}</th><th>{ui.approvedTeams}</th><th>{ui.proposedDates}</th><th>{ui.approvedStart}</th><th>{ui.approvedCompletion}</th></tr></thead>
              <tbody>{(latestProposal.areaItems || []).map((item) => {
                const value = overrides[item.projectAreaId] || {};
                return (
                  <tr key={item.projectAreaId}>
                    <td>{item.areaName || `#${item.projectAreaId}`}</td><td>{item.parallelWave}</td><td>{item.recommendedTeamCount}</td>
                    <td><input aria-label={`${ui.approvedTeams} - ${item.projectAreaId}`} min="1" type="number" value={value.approvedTeamCount || ''} onChange={(event) => updateOverride(setOverrides, item.projectAreaId, 'approvedTeamCount', Number(event.target.value))} /></td>
                    <td>{item.proposedStartDate} — {item.proposedCompletionDate}</td>
                    <td><input aria-label={`${ui.approvedStart} - ${item.projectAreaId}`} type="date" value={value.approvedStartDate || ''} onChange={(event) => updateOverride(setOverrides, item.projectAreaId, 'approvedStartDate', event.target.value)} /></td>
                    <td><input aria-label={`${ui.approvedCompletion} - ${item.projectAreaId}`} type="date" value={value.approvedCompletionDate || ''} onChange={(event) => updateOverride(setOverrides, item.projectAreaId, 'approvedCompletionDate', event.target.value)} /></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          <label className="project-approval-reason"><span>{ui.approvalReason}</span><textarea aria-label={ui.approvalReason} rows="3" value={approvalReason} onChange={(event) => setApprovalReason(event.target.value)} /></label>
          <div className="project-planning-actions"><button disabled={!approvalValid || approving} type="button" onClick={approve}><FiCheckCircle /> {approving ? ui.approving : ui.approve}</button></div>
        </section>
      ) : null}
    </section>
  );
}

function PlanSummary({ label, plan, ui, empty = 'Not available' }) {
  return (
    <article className="project-panel project-plan-summary-card">
      <h3>{label}</h3>
      {!plan ? <p className="project-muted">{empty}</p> : <dl><div><dt>{ui.version}</dt><dd>{plan.versionNumber}</dd></div><div><dt>{ui.sourceRevision}</dt><dd>{plan.sourceRevision}</dd></div><div><dt>{ui.profileVersion}</dt><dd>{plan.profileVersion}</dd></div><div><dt>{ui.expected}</dt><dd>{plan.expectedCompletionDate}</dd></div><div><dt>{ui.opportunityDate}</dt><dd>{plan.opportunityCompletionDate}</dd></div><div><dt>{ui.required}</dt><dd>{plan.requiredCompletionDate}</dd></div><div><dt>{ui.risk}</dt><dd className={`project-risk-${plan.riskLevel}`}>{plan.riskLevel}</dd></div></dl>}
    </article>
  );
}

function profileToForm(profile = {}) {
  return {
    expectedVersion: Number(profile.version || 0),
    windowUnitsPerTeamDay: Number(profile.windowUnitsPerTeamDay || 7),
    splitUnitsPerTeamDay: Number(profile.splitUnitsPerTeamDay || 4),
    workingIsoWeekdays: Array.isArray(profile.workingIsoWeekdays) ? profile.workingIsoWeekdays : [7, 1, 2, 3, 4],
    nonWorkingDatesText: (profile.nonWorkingDates || []).join(', '),
    mobilizationWorkingDays: Number(profile.mobilizationWorkingDays ?? 1),
    riskBufferPercent: Number(profile.riskBufferPercent ?? 15),
    availableTeamCount: profile.availableTeamCount ?? '',
    planStartDate: profile.planStartDate || '',
    requiredCompletionDate: profile.requiredCompletionDate || '',
    productivityChangeReason: profile.productivityChangeReason || '',
  };
}

function formToPayload(form) {
  return {
    expectedVersion: Number(form.expectedVersion),
    windowUnitsPerTeamDay: Number(form.windowUnitsPerTeamDay),
    splitUnitsPerTeamDay: Number(form.splitUnitsPerTeamDay),
    workingIsoWeekdays: form.workingIsoWeekdays,
    nonWorkingDates: form.nonWorkingDatesText.split(',').map((item) => item.trim()).filter(Boolean),
    mobilizationWorkingDays: Number(form.mobilizationWorkingDays),
    riskBufferPercent: Number(form.riskBufferPercent),
    availableTeamCount: Number(form.availableTeamCount),
    planStartDate: form.planStartDate,
    requiredCompletionDate: form.requiredCompletionDate,
    productivityChangeReason: form.productivityChangeReason.trim(),
  };
}

function toggleNumber(values, value) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value].sort((a, b) => a - b);
}

function updateOverride(setOverrides, areaId, field, value) {
  setOverrides((current) => ({ ...current, [areaId]: { ...(current[areaId] || {}), [field]: value } }));
}
