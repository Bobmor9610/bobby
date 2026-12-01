import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { OPERATIONS_WORKSPACES, operationsBasePath } from '../../../utils/operationsDashboard';
import './operationsDashboard.css';

// "مساحات العمل": the existing operations tools as tabs beside the page title. Each tab is its own
// route, so the deep links and the browser back button keep working. From 1024px the tabs are a
// visible strip (CSS); below that they sit behind a menu button that Escape and an outside click
// close, returning focus to the button.
export default function OperationsWorkspaceSwitcher({ role, current = 'dashboard', lang = 'ar' }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const toggleRef = useRef(null);
  const language = lang === 'en' ? 'en' : 'ar';
  const base = operationsBasePath(role);
  const title = language === 'en' ? 'Workspaces' : 'مساحات العمل';
  const currentWorkspace = OPERATIONS_WORKSPACES.find((workspace) => workspace.key === current) || OPERATIONS_WORKSPACES[0];

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  return (
    <div className={`ops-ws-switcher${open ? ' is-open' : ''}`} data-testid="workspace-switcher" ref={rootRef}>
      <button
        aria-controls="ops-ws-switcher-list"
        aria-expanded={open ? 'true' : 'false'}
        className="ops-ws-switcher__toggle"
        onClick={() => setOpen((value) => !value)}
        ref={toggleRef}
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
