import React from 'react';
import { Link } from 'react-router-dom';
import { listLinkState, targetHref } from '../../../utils/operationsDashboard';

// A dashboard number: a link to the list behind it (built from the server target). A zero is grey
// but still opens the same, empty list. Without a list the number is plain text.
export default function DashboardLink({ target, role, state, children, className = '', ariaLabel, id, testId, title, onNavigate }) {
  const href = targetHref(target, { role });
  const zero = children === 0 || children === '0';
  const classes = ['ops-num', zero ? 'is-zero' : '', className].filter(Boolean).join(' ');
  if (!href) {
    return <span className={`${classes} is-plain`} data-testid={testId} title={title}>{children}</span>;
  }
  return (
    <Link aria-label={ariaLabel} className={classes} data-testid={testId} id={id} onClick={onNavigate ? () => onNavigate(id) : undefined} state={listLinkState(state, { id, target, count: typeof children === 'number' ? children : null })} title={title} to={href}>
      {children}
    </Link>
  );
}
