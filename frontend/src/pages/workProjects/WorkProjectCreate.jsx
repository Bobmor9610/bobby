import React, { useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { newRequestId, workProjectsApi, workProjectsErrorMessage } from '../../services/workProjectsApi';
import './workProjects.css';

// The limits mirror normalizeCreateProject in edge-api/src/services/workProjectsInput.js.
function readForm({ name, startDate, targetDate, areas }) {
  const body = {
    name: name.trim(),
    startDate: startDate || null,
    targetDate: targetDate || null,
    areas: areas.split('\n').map((line) => line.trim()).filter(Boolean),
  };
  let error = '';
  if (!body.name) error = 'اسم المشروع مطلوب.';
  else if ([...body.name].length > 200) error = 'اسم المشروع: الحد الأقصى 200 حرف.';
  else if (body.startDate && body.targetDate && body.targetDate < body.startDate) error = 'تاريخ الهدف قبل تاريخ البداية.';
  else if (!body.areas.length) error = 'أدخل منطقة واحدة على الأقل.';
  else if (body.areas.length > 200) error = 'الحد الأقصى 200 منطقة.';
  else if (body.areas.some((area) => [...area].length > 120)) error = 'اسم المنطقة: الحد الأقصى 120 حرف.';
  else if (new Set(body.areas).size !== body.areas.length) error = 'اسم منطقة مكرر.';
  return { body, error };
}

export default function WorkProjectCreate() {
  const base = useLocation().pathname.replace(/\/new\/?$/, '');
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', startDate: '', targetDate: '', areas: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // The same form sent again keeps its id, so a retry after a timeout cannot create two projects.
  const requestId = useRef('');

  const change = (event) => {
    const { name, value } = event.target;
    requestId.current = '';
    setForm((current) => ({ ...current, [name]: value }));
  };

  const submit = async (event) => {
    event.preventDefault();
    const { body, error: problem } = readForm(form);
    setError(problem);
    if (problem) return;
    setSaving(true);
    requestId.current = requestId.current || newRequestId();
    try {
      const { project } = await workProjectsApi.create(body, { clientRequestId: requestId.current });
      navigate(`${base}/${project.id}`);
    } catch (failure) {
      setError(workProjectsErrorMessage(failure));
      setSaving(false);
    }
  };

  return (
    <section className="page-shell work-projects" dir="rtl">
      <header className="panel work-title-row">
        <h1>مشروع جديد</h1>
        <Link className="btn-light" to={base}>رجوع</Link>
      </header>
      <form className="panel work-form" noValidate onSubmit={submit}>
        <label>
          اسم المشروع
          <input maxLength={200} name="name" onChange={change} value={form.name} />
        </label>
        <div className="work-form-row">
          <label>
            تاريخ البداية
            <input name="startDate" onChange={change} type="date" value={form.startDate} />
          </label>
          <label>
            تاريخ الهدف
            <input min={form.startDate || undefined} name="targetDate" onChange={change} type="date" value={form.targetDate} />
          </label>
        </div>
        <label>
          المناطق (منطقة في كل سطر)
          <textarea name="areas" onChange={change} rows={5} value={form.areas} />
        </label>
        {error ? <p className="work-error" role="alert">{error}</p> : null}
        <button className="btn-primary" disabled={saving} type="submit">{saving ? 'جارٍ الحفظ...' : 'إنشاء المشروع'}</button>
      </form>
    </section>
  );
}
