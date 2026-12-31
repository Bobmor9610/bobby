import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { workProjectsApi, workProjectsErrorMessage } from '../../services/workProjectsApi';
import { PROJECT_STATUS_LABELS } from './labels';
import './workProjects.css';

export default function WorkProjectsList() {
  const base = useLocation().pathname.replace(/\/+$/, '');
  const [state, setState] = useState({ loading: true, projects: [], error: '' });

  useEffect(() => {
    let active = true;
    workProjectsApi.list()
      .then((data) => { if (active) setState({ loading: false, projects: data?.projects || [], error: '' }); })
      .catch((error) => { if (active) setState({ loading: false, projects: [], error: workProjectsErrorMessage(error) }); });
    return () => { active = false; };
  }, []);

  return (
    <section className="page-shell work-projects" dir="rtl">
      <header className="panel work-title-row">
        <h1>المشاريع الميدانية</h1>
        <Link className="btn-primary" to={`${base}/new`}>مشروع جديد</Link>
      </header>
      {state.error ? <p className="work-error" role="alert">{state.error}</p> : null}
      {state.loading ? <p className="work-muted" role="status">جارٍ التحميل...</p> : null}
      {!state.loading && !state.error && !state.projects.length ? <p className="panel work-muted">لا توجد مشاريع بعد.</p> : null}
      {state.projects.length ? (
        <div className="panel work-table">
          <table>
            <thead>
              <tr>
                <th>المشروع</th><th>الحالة</th><th>البداية</th><th>الهدف</th>
                <th>المواقع</th><th>الوحدات المخططة</th><th>الوحدات المركبة</th>
              </tr>
            </thead>
            <tbody>
              {state.projects.map((project) => (
                <tr key={project.id}>
                  <td><Link to={`${base}/${project.id}`}>{project.name}</Link></td>
                  <td>{PROJECT_STATUS_LABELS[project.status] || project.status}</td>
                  <td>{project.startDate || '—'}</td>
                  <td>{project.targetDate || '—'}</td>
                  <td>{project.siteCount}</td>
                  <td>{project.plannedUnits}</td>
                  <td>{project.installedUnits}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
