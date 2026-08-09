import React from 'react';

/**
 * Presentational inline badge.
 * @param {React.HTMLAttributes<HTMLSpanElement>} props
 */
export default function Badge({ children, className = '', ...props }) {
  const classes = ['ui-badge', className].filter(Boolean).join(' ');
  return <span className={classes} {...props}>{children}</span>;
}
