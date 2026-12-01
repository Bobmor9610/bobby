import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { OPERATIONS_WORKSPACES, operationsBasePath } from '../../../utils/operationsDashboard';
import './operationsDashboard.css';

// "مساحات العمل": the existing operations tools as tabs beside the page title. Each tab is its own
// route, so the deep links and the browser back button keep working.
export default function OperationsWorkspaceSwitcher({ role, current = 'dashboard', lang = 'ar' }) {
  const [open, setOpen] = useState(false);
  const language = lang === 'en' ? 'en' : 'ar';
  const base = operationsBasePath(role);
  const title = language === 'en' ? 'Workspaces' : 'مساحات العمل';
  const currentWorkspace = OPERATIONS_WORKSPACES.find((workspace) => workspace.key === current) || OPERATIONS_WORKSPACES[0];
  return (
    <div className={`ops-ws-switcher${open ? ' is-open' : ''}`} data-testid="workspace-switcher">
      <button
        aria-controls="ops-ws-switcher-list"
        aria-expanded={open ? 'true' : 'false'}
        className="ops-ws-switcher__toggle"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        {title}<span aria-hidden="true"> · </span><span className="ops-ws-switcher__current">{currentWorkspace[language]}</span>
      </button>
      <nav aria-label={title} className="ops-ws-switcher__nav" id="ops-ws-switcher-list">
        <ul>
          {OPERATIONS_WORKSPACES.map((workspace) => (
            <li key={workspace.key}>
              <Link
                aria-current={workspace.key === current ? 'page' : undefined}
                className={workspace.key === current ? 'is-current' : ''}
                data-workspace={workspace.key}
                onClick={() => setOpen(false)}
                to={`${base}${workspace.suffix}`}
              >
                {workspace[language]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
